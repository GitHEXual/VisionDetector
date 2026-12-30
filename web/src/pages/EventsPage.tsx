import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DashChrome } from "../components/DashChrome";
import { DetectionFrame, boxAtTime } from "../components/DetectionFrame";
import { api, type NnEvent } from "../api/client";
import { readEventsCache, writeEventsCache } from "../api/sessionCache";
import { appUrl } from "../api/prefix";
import { pageItems } from "./cameraTimeline";
import "./dashboard.css";

const SEV_LABELS = ["Норма", "Внимание", "Высокая"] as const;
const STATUS_MOD: Record<string, string> = {
  Новое: "new",
  Обработано: "done",
  Закрыто: "closed",
};
const LABEL_RU: Record<string, string> = {
  fight: "Драка",
  fall: "Падение человека",
  fire: "Огонь",
  normal: "Обычная активность",
};
const STATUS_ORDER = ["Новое", "Обработано", "Закрыто"] as const;
const SORT_OPTIONS = [
  { id: "time-desc", label: "Сначала новые" },
  { id: "time-asc", label: "Сначала старые" },
  { id: "sev-desc", label: "Сначала важные" },
  { id: "conf-desc", label: "По уверенности" },
  { id: "status", label: "По статусу" },
] as const;

type SortId = (typeof SORT_OPTIONS)[number]["id"];

const PAGE_SIZE = 12;

function eventsLabel(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} запись`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} записи`;
  return `${count} записей`;
}

function peakBox(row: NnEvent) {
  const boxes = row.boxes?.boxes;
  if (!boxes?.length) return null;
  const peak = Math.min(row.boxes?.peak ?? 0, boxes.length - 1);
  return boxes[peak] || boxes[0];
}

function EventPreview({ row }: { row: NnEvent }) {
  const [time, setTime] = useState(0);
  const [hot, setHot] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const src = row.clip_url || row.overlay_url;
  const poster = row.preview_url || row.overlay_preview_url;
  const playClip = Boolean(src && hot);
  const box = playClip ? boxAtTime(row.boxes?.boxes, row.boxes?.fps || 16, time, row.boxes?.peak || 0) : peakBox(row);
  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (!video) return;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [playClip]);
  return (
    <div
      className="eventCardMedia"
      onMouseEnter={() => setHot(true)}
      onMouseLeave={() => {
        setHot(false);
        setTime(0);
      }}
    >
      {playClip ? (
        <video
          ref={videoRef}
          key={src}
          src={appUrl(src || "")}
          poster={poster ? appUrl(poster) : undefined}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        />
      ) : poster ? (
        <img src={appUrl(poster)} alt="" />
      ) : (
        <div className="eventCardEmpty">Нет фрагмента</div>
      )}
      <div className="eventCardShade" />
      <DetectionFrame
        box={box}
        label={LABEL_RU[row.label] || row.label}
        confidence={row.confidence}
        tone={(row.label as "fire" | "fight" | "fall" | "normal") || "fire"}
      />
    </div>
  );
}

export function EventsPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<NnEvent[]>(() => readEventsCache() ?? []);
  const [listReady, setListReady] = useState(() => Boolean(readEventsCache()?.length));
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<NnEvent | null>(null);
  const [showOverlay, setShowOverlay] = useState(true);
  const [viewerTime, setViewerTime] = useState(0);
  const [sevFilter, setSevFilter] = useState<number[]>([]);
  const [statusFilter, setStatusFilter] = useState<string[]>([]);
  const [sort, setSort] = useState<SortId>("time-desc");

  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelected(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();
    const load = async (attempt = 0) => {
      try {
        const payload = await api.nnEvents(undefined, abort.signal);
        if (cancelled) return;
        const items = payload.items || [];
        writeEventsCache(items);
        setRows(items);
        setListReady(true);
        setError("");
      } catch (err) {
        if (cancelled || abort.signal.aborted) return;
        if (attempt < 3) {
          window.setTimeout(() => {
            if (!cancelled) void load(attempt + 1);
          }, 400 * (attempt + 1));
          return;
        }
        setListReady(true);
        if (!readEventsCache()?.length) {
          setError(err instanceof Error ? err.message : "Не удалось загрузить события");
        }
      }
    };
    void load();
    const id = window.setInterval(() => void load(), 8000);
    return () => {
      cancelled = true;
      abort.abort();
      window.clearInterval(id);
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const next = rows.filter((row) => {
      const blob = `${row.camera_name} ${row.description} ${row.label} ${row.fragment} ${row.status}`.toLowerCase();
      if (q && !blob.includes(q)) return false;
      if (sevFilter.length && !sevFilter.includes(row.sev)) return false;
      if (statusFilter.length && !statusFilter.includes(row.status)) return false;
      return true;
    });
    next.sort((a, b) => {
      if (sort === "time-asc") return a.started_at - b.started_at || a.id - b.id;
      if (sort === "sev-desc") return b.sev - a.sev || b.started_at - a.started_at;
      if (sort === "conf-desc") return b.confidence - a.confidence || b.started_at - a.started_at;
      if (sort === "status") {
        return STATUS_ORDER.indexOf(a.status as (typeof STATUS_ORDER)[number]) - STATUS_ORDER.indexOf(b.status as (typeof STATUS_ORDER)[number]) || b.started_at - a.started_at;
      }
      return b.started_at - a.started_at || b.id - a.id;
    });
    return next;
  }, [query, rows, sevFilter, statusFilter, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const pagerItems = pageItems(totalPages, safePage - 1);
  const rangeFrom = filtered.length ? (safePage - 1) * PAGE_SIZE + 1 : 0;
  const rangeTo = Math.min(filtered.length, safePage * PAGE_SIZE);
  const filtersOn = Boolean(query.trim() || sevFilter.length || statusFilter.length);

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (selected) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA")) return;
      if (event.key === "ArrowLeft" && safePage > 1) {
        event.preventDefault();
        setPage((value) => Math.max(1, value - 1));
      }
      if (event.key === "ArrowRight" && safePage < totalPages) {
        event.preventDefault();
        setPage((value) => Math.min(totalPages, value + 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [safePage, selected, totalPages]);

  const goToPage = (next: number) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const mark = async (row: NnEvent, status: string) => {
    if (row.status === status) return;
    try {
      const payload = await api.nnEventStatus(row.id, status);
      setRows((current) => current.map((item) => (item.id === row.id ? payload.item : item)));
      setSelected((current) => (current?.id === row.id ? payload.item : current));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось изменить статус");
    }
  };

  const open = (row: NnEvent) => {
    setSelected(row);
    setShowOverlay(true);
    setViewerTime(0);
  };

  const goToFragment = (row: NnEvent) => {
    const params = new URLSearchParams({
      camera: row.camera_id,
      from: String(row.started_at),
      to: String(row.ended_at),
    });
    navigate(`/archive?${params.toString()}`);
  };

  const toggleSev = (sev: number) => {
    setSevFilter((current) => (current.includes(sev) ? current.filter((item) => item !== sev) : [...current, sev]));
    setPage(1);
  };

  const toggleStatus = (status: string) => {
    setStatusFilter((current) => (current.includes(status) ? current.filter((item) => item !== status) : [...current, status]));
    setPage(1);
  };

  return (
    <div className="dash">
      <DashChrome kicker="Журнал" title="События" />
      <section className="eventsToolbar panelCard">
        <div className="eventsBar">
          <input
            className="eventsSearch"
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPage(1);
            }}
            placeholder="Поиск по камере, описанию, таймкоду…"
          />
          <label className="eventsSort">
            <span>Сортировка</span>
            <select
              value={sort}
              onChange={(event) => {
                setSort(event.target.value as SortId);
                setPage(1);
              }}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <span className="muted">{eventsLabel(filtered.length)}</span>
        </div>
        {error ? <div className="muted">{error}</div> : null}
        <div className="eventsFilterRow" aria-label="Фильтры событий">
          <span className="eventsFilterLabel">Важность</span>
          {SEV_LABELS.map((label, sev) => (
            <button
              key={label}
              className={`eventsFilterChip eventsFilterChip--sev-${sev}${sevFilter.includes(sev) ? " is-active" : ""}`}
              type="button"
              onClick={() => toggleSev(sev)}
            >
              <i className={`eventsSwatch eventsSwatch--sev-${sev}`} />
              {label}
            </button>
          ))}
          <span className="eventsFilterSplit" aria-hidden="true" />
          <span className="eventsFilterLabel">Статус</span>
          {STATUS_ORDER.map((status) => (
            <button
              key={status}
              className={`eventsFilterChip eventsFilterChip--st-${STATUS_MOD[status]}${statusFilter.includes(status) ? " is-active" : ""}`}
              type="button"
              onClick={() => toggleStatus(status)}
            >
              <i className={`eventsSwatch eventsSwatch--st-${STATUS_MOD[status]}`} />
              {status}
            </button>
          ))}
        </div>
      </section>

      {visible.length === 0 ? (
        <div className="panelCard eventsEmpty">
          {!listReady
            ? "Загрузка событий…"
            : filtersOn
              ? "Нет событий по выбранным фильтрам."
              : "Нарушений, распознанных моделью, пока нет."}
        </div>
      ) : (
        <div className="eventsGrid">
          {visible.map((row) => (
            <article key={row.id} className={`eventCard panelCard eventsBadge--sev-edge-${row.sev}`}>
              <button className="eventCardHit" type="button" onClick={() => open(row)}>
                <EventPreview row={row} />
                <div className="eventCardBody">
                  <div className="eventCardTop">
                    <strong>{LABEL_RU[row.label] || row.label}</strong>
                    <span className={`eventsBadge eventsBadge--sev-${row.sev}`}>{SEV_LABELS[row.sev]}</span>
                  </div>
                  <div className="eventCardMeta">{row.camera_name}</div>
                  <div className="eventCardMeta">{row.fragment}</div>
                  <p>{row.description}</p>
                  <div className="eventCardFoot">
                    <span className={`eventsBadge eventsBadge--st-${STATUS_MOD[row.status] || "new"}`}>{row.status}</span>
                    <span className="muted">{Math.round(row.confidence * 100)}%</span>
                  </div>
                </div>
              </button>
              <div className="eventCardActions">
                <button className="ghostBtn eventJumpBtn" type="button" onClick={() => goToFragment(row)}>
                  Перейти к фрагменту
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      <div className="eventsPagerBar">
        <span className="muted">
          {filtered.length ? `${rangeFrom}–${rangeTo} из ${filtered.length}` : "Нет записей"}
        </span>
        <div className="dashPager" role="navigation" aria-label="Страницы событий">
          <button
            type="button"
            className="dashPagerArrow"
            aria-label="Предыдущая страница"
            disabled={safePage <= 1}
            onClick={() => goToPage(safePage - 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M14.5 5.5 8 12l6.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" />
            </svg>
          </button>
          <div className="dashPagerPages">
            {pagerItems.map((item, index) =>
              item === "gap" ? (
                <span key={`gap-${index}`} className="dashPagerGap" aria-hidden>
                  …
                </span>
              ) : (
                <button
                  key={item}
                  type="button"
                  className={safePage === item + 1 ? "is-active" : undefined}
                  aria-label={`Страница ${item + 1}`}
                  aria-current={safePage === item + 1 ? "page" : undefined}
                  onClick={() => goToPage(item + 1)}
                >
                  {item + 1}
                </button>
              ),
            )}
          </div>
          <button
            type="button"
            className="dashPagerArrow"
            aria-label="Следующая страница"
            disabled={safePage >= totalPages}
            onClick={() => goToPage(safePage + 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M9.5 5.5 16 12l-6.5 6.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="square" />
            </svg>
          </button>
        </div>
      </div>

      {selected ? (
        <div
          className="eventViewer"
          role="dialog"
          aria-modal="true"
          aria-label="Просмотр фрагмента"
          onClick={() => setSelected(null)}
        >
          <div className="eventViewerCard panelCard" onClick={(event) => event.stopPropagation()}>
            <button className="eventViewerClose" type="button" aria-label="Закрыть" onClick={() => setSelected(null)}>
              <span />
            </button>
            <div className="eventViewerHead">
              <div>
                <div className="dashKicker">{selected.camera_name}</div>
                <h2>{LABEL_RU[selected.label] || selected.label}</h2>
                <p className="muted">{selected.description}</p>
                <p className="muted">Таймкод фрагмента: {selected.fragment}</p>
              </div>
            </div>
            <div className="eventViewerMedia">
              {selected.clip_url || selected.overlay_url ? (
                <div className="eventViewerStage">
                  <video
                    key={selected.clip_url || selected.overlay_url}
                    src={appUrl(selected.clip_url || selected.overlay_url || "")}
                    controls
                    autoPlay
                    loop
                    muted
                    playsInline
                    onTimeUpdate={(event) => setViewerTime(event.currentTarget.currentTime)}
                  />
                  {showOverlay ? (
                    <DetectionFrame
                      box={boxAtTime(selected.boxes?.boxes, selected.boxes?.fps || 16, viewerTime, selected.boxes?.peak || 0)}
                      label={LABEL_RU[selected.label] || selected.label}
                      confidence={selected.confidence}
                      tone={(selected.label as "fire" | "fight" | "fall" | "normal") || "fire"}
                    />
                  ) : null}
                </div>
              ) : selected.preview_url ? (
                <div className="eventViewerStage">
                  <img src={appUrl(selected.preview_url)} alt="Фрагмент события" />
                  {showOverlay ? (
                    <DetectionFrame
                      box={peakBox(selected)}
                      label={LABEL_RU[selected.label] || selected.label}
                      confidence={selected.confidence}
                      tone={(selected.label as "fire" | "fight" | "fall" | "normal") || "fire"}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="muted">Фрагмент недоступен</div>
              )}
            </div>
            <div className="eventViewerActions">
              <div className="dashViewToggle" role="group" aria-label="Вид фрагмента">
                <button
                  type="button"
                  className={showOverlay ? "is-active" : undefined}
                  aria-pressed={showOverlay}
                  onClick={() => setShowOverlay(true)}
                >
                  Модель
                </button>
                <button
                  type="button"
                  className={!showOverlay ? "is-active" : undefined}
                  aria-pressed={!showOverlay}
                  onClick={() => setShowOverlay(false)}
                >
                  Исходный
                </button>
              </div>
              <button className="ghostBtn eventJumpBtn" type="button" onClick={() => goToFragment(selected)}>
                Перейти к фрагменту
              </button>
              <span className="eventsFilterSplit" aria-hidden="true" />
              <div className="eventViewerStatus" aria-label="Статус события">
                <span className="eventsFilterLabel">Статус</span>
                {STATUS_ORDER.map((status) => (
                  <button
                    key={status}
                    className={`eventsFilterChip eventsFilterChip--st-${STATUS_MOD[status]}${selected.status === status ? " is-active" : ""}`}
                    type="button"
                    onClick={() => void mark(selected, status)}
                  >
                    <i className={`eventsSwatch eventsSwatch--st-${STATUS_MOD[status]}`} />
                    {status}
                  </button>
                ))}
              </div>
            </div>
            <div className="eventScores">
              {Object.entries(selected.scores || {}).map(([label, score]) => (
                <span key={label}>
                  {LABEL_RU[label] || label}: {(Number(score) * 100).toFixed(1)}%
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
