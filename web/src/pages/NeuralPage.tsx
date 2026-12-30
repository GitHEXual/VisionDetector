import { useEffect, useMemo, useRef, useState } from "react";
import { DashChrome } from "../components/DashChrome";
import { api, type NnModelsPayload } from "../api/client";
import { useSession } from "../auth/session";
import { NeuralConnect } from "./NeuralConnect";
import "./dashboard.css";
import "./neural.css";

type NeuralIcon = "car" | "face" | "motion" | "shield" | "fight" | "camera" | "road" | "snow" | "trash" | "sun" | "works" | "fire";
type TabId = "library" | "manage" | "scenarios";

const LIBRARY: Array<{
  icon: NeuralIcon;
  title: string;
  description: string;
  nets: number;
  status: "on" | "off";
  model: string;
}> = [
  { icon: "shield", title: "Аварийные ситуации", description: "R3D-18 распознаёт драку, падение человека и огонь по видеопотоку камер и пишет нарушения в журнал событий.", nets: 1, status: "on", model: "R3D-18" },
  { icon: "fire", title: "Детектор огня", description: "Класс fire модели R3D-18: возгорание и открытое пламя в кадре камеры.", nets: 1, status: "on", model: "R3D-18" },
  { icon: "motion", title: "Падение человека", description: "Класс fall модели R3D-18: человек падает или уже лежит после падения.", nets: 1, status: "on", model: "R3D-18" },
  { icon: "fight", title: "Драка", description: "Класс fight модели R3D-18: агрессивное взаимодействие людей в кадре.", nets: 1, status: "on", model: "R3D-18" },
  { icon: "car", title: "Распознавание госномеров", description: "Автоматическое чтение номерных знаков автомобилей в реальном времени.", nets: 2, status: "off", model: "LPR v2" },
  { icon: "face", title: "Лица", description: "Идентификация людей по лицу.", nets: 1, status: "off", model: "FaceNet v3" },
  { icon: "camera", title: "Контроль качества изображения", description: "Оповещения о неисправностях камер и потере качества видеопотока.", nets: 10, status: "off", model: "QC Monitor" },
  { icon: "road", title: "Контроль состояния дорог", description: "Контроль граффити, разметки, объявлений и визуального состояния территории.", nets: 7, status: "off", model: "Road AI" },
  { icon: "snow", title: "Контроль дорог в зимний период", description: "Отслеживание снега, наледи и снежных навалов на дорожном покрытии.", nets: 4, status: "off", model: "Winter v1" },
  { icon: "trash", title: "Контроль наличия мусора", description: "Распознавание мусора, переполненных контейнеров и нарушений чистоты.", nets: 4, status: "off", model: "TKO Monitor" },
  { icon: "sun", title: "Содержание дорог летом", description: "Контроль качества дорожного полотна для планирования ремонтных работ.", nets: 7, status: "off", model: "Summer v1" },
  { icon: "works", title: "Контроль дорожных работ", description: "Определение работ по ограждениям, навалам грунта, разрытиям и технике.", nets: 14, status: "off", model: "Works AI" },
];

const SCENARIOS = [
  { name: "Драка на камере", description: "R3D-18 фиксирует fight выше порога 55% и создаёт событие с фрагментом", active: true, trigger: "Класс fight, уверенность ≥ 55%", action: "Запись в журнал + подсветка Grad-CAM" },
  { name: "Падение человека", description: "R3D-18 фиксирует fall и сохраняет таймкод фрагмента", active: true, trigger: "Класс fall, уверенность ≥ 55%", action: "Запись в журнал + подсветка Grad-CAM" },
  { name: "Огонь на камере", description: "R3D-18 фиксирует fire и сохраняет исходный клип и overlay", active: true, trigger: "Класс fire, уверенность ≥ 55%", action: "Запись в журнал + подсветка Grad-CAM" },
];

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "library", label: "Библиотека" },
  { id: "manage", label: "Управление" },
  { id: "scenarios", label: "Сценарии" },
];

function netsLabel(count: number) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} нейросеть`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} нейросети`;
  return `${count} нейросетей`;
}

function NeuralIcon({ name }: { name: NeuralIcon }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg className="neuralIcon" viewBox="0 0 24 24" aria-hidden>
      {name === "car" ? (
        <>
          <path d="M4 13l1.8-5.2A3 3 0 0 1 8.6 6h6.8a3 3 0 0 1 2.8 1.8L20 13" {...common} />
          <path d="M5 13h14v5H5z" {...common} />
          <circle cx="8" cy="15.5" r="1" fill="currentColor" />
          <circle cx="16" cy="15.5" r="1" fill="currentColor" />
        </>
      ) : null}
      {name === "face" ? (
        <>
          <circle cx="12" cy="8" r="4" {...common} />
          <path d="M5 21a7 7 0 0 1 14 0" {...common} />
        </>
      ) : null}
      {name === "motion" ? (
        <>
          <circle cx="12" cy="5" r="2" {...common} />
          <path d="M8 21l2.2-6.2L7 12.5 9.5 9h5l2 3.2" {...common} />
          <path d="M10.2 14.8L14 21" {...common} />
        </>
      ) : null}
      {name === "shield" ? (
        <>
          <path d="M12 3l7 3v5c0 4.4-2.8 8.2-7 10-4.2-1.8-7-5.6-7-10V6l7-3z" {...common} />
          <path d="M9 12l2 2 4-5" {...common} />
        </>
      ) : null}
      {name === "fight" ? (
        <>
          <circle cx="8" cy="6.5" r="2" {...common} />
          <circle cx="16" cy="6.5" r="2" {...common} />
          <path d="M5 20v-4.2c0-1.6 1.2-2.8 2.8-2.8H10" {...common} />
          <path d="M19 20v-4.2c0-1.6-1.2-2.8-2.8-2.8H14" {...common} />
          <path d="M10 13.5l4-2.2M14 13.5l-4-2.2" {...common} />
        </>
      ) : null}
      {name === "camera" ? (
        <>
          <path d="M4 8h4l1.5-2h5L16 8h4v10H4z" {...common} />
          <circle cx="12" cy="13" r="3" {...common} />
        </>
      ) : null}
      {name === "road" ? (
        <>
          <path d="M8 21l3-18M16 21L13 3" {...common} />
          <path d="M12 7v2M12 12v2M12 17v2" {...common} />
        </>
      ) : null}
      {name === "snow" ? (
        <>
          <path d="M12 3v18M5 7l14 10M19 7L5 17" {...common} />
        </>
      ) : null}
      {name === "trash" ? (
        <>
          <path d="M5 7h14M9 7V5h6v2M7 7l1 14h8l1-14" {...common} />
        </>
      ) : null}
      {name === "sun" ? (
        <>
          <circle cx="12" cy="12" r="4" {...common} />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" {...common} />
        </>
      ) : null}
      {name === "works" ? (
        <>
          <path d="M7 21l5-18 5 18" {...common} />
          <path d="M9 14h6M8 18h8" {...common} />
        </>
      ) : null}
      {name === "fire" ? <path d="M12 22c3.4 0 6-2.4 6-5.8 0-2.9-1.8-5.2-4.8-8.2-.3 2-1.1 3.4-2.2 4.4.2-2.8-1-5-3-6.4.2 3.7-2 5.8-2 9.8C6 19.6 8.6 22 12 22z" {...common} /> : null}
    </svg>
  );
}

export function NeuralPage() {
  const { can } = useSession();
  const canManage = can("camera.control");
  const [tab, setTab] = useState<TabId>("library");
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [catalog, setCatalog] = useState<NnModelsPayload | null>(null);
  const [modelBusy, setModelBusy] = useState(false);
  const [modelError, setModelError] = useState("");
  const modelBusyRef = useRef(false);
  modelBusyRef.current = modelBusy;
  const connected = Boolean(catalog?.connected);
  const modelName = catalog?.active?.name || String(status?.model || "R3D-18");
  const library = useMemo(
    () =>
      LIBRARY.map((item) =>
        item.model === "R3D-18" ? { ...item, status: connected ? ("on" as const) : ("off" as const) } : item,
      ),
    [connected],
  );
  const active = useMemo(() => library.filter((item) => item.status === "on"), [library]);
  const watching = Array.isArray(status?.watching) ? (status?.watching as string[]) : [];
  const lastScan = (status?.last_scan || null) as { camera_id?: string; prediction?: string; confidence?: number } | null;
  const ready = Boolean(status?.ready) && connected;

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const [payload, models] = await Promise.all([api.nnStatus(), api.nnModels()]);
        if (!cancelled) {
          setStatus(payload);
          if (!modelBusyRef.current) setCatalog(models);
        }
      } catch {
        if (!cancelled) setStatus({ alive: false, ready: false });
      }
    };
    void load();
    const id = window.setInterval(() => void load(), 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  const lastScanLabel = lastScan?.camera_id
    ? `${lastScan.camera_id}: ${lastScan.prediction || "скан"}${
        lastScan.confidence != null ? ` ${Math.round(lastScan.confidence * 100)}%` : ""
      }`
    : "ожидание первого скана";

  return (
    <div className="dash dash--neural">
      <DashChrome kicker="Модели" title="Нейросети" />

      <section className="neuralHero">
        <div className="neuralHeroTop">
          <div className="neuralKicker">Видеоаналитика</div>
          <div className={`neuralLive${ready ? " is-on" : ""}`}>
            <i />
            <span>{ready ? "Модель на связи" : connected ? "Ожидает запуска" : "Модель отключена"}</span>
          </div>
        </div>
        <p className="neuralLead">
          {connected
            ? `${modelName} следит за камерами и передаёт драки, падения и огонь в журнал событий.`
            : "Подключите обученную модель R3D-18, чтобы распознавание снова работало на камерах."}
        </p>
      </section>

      <section className="neuralStats" aria-label="Состояние модели">
        <article className="neuralStat">
          <span>Модель</span>
          <strong>{modelName}</strong>
          <em>{ready ? "подключена к камерам" : connected ? "ожидает запуска" : "не подключена"}</em>
        </article>
        <article className="neuralStat">
          <span>Устройство</span>
          <strong>{String(status?.device || "—")}</strong>
          <em>инференс видео</em>
        </article>
        <article className="neuralStat">
          <span>Камеры в работе</span>
          <strong>{watching.length}</strong>
          <em>{lastScanLabel}</em>
        </article>
        <article className="neuralStat">
          <span>Подключено</span>
          <strong>
            {active.length}
            <small> / {library.length}</small>
          </strong>
          <em>{SCENARIOS.length} сценария</em>
        </article>
      </section>

      <NeuralConnect
        catalog={catalog}
        canManage={canManage}
        busy={modelBusy}
        error={modelError}
        onCatalog={setCatalog}
        onBusy={setModelBusy}
        onError={setModelError}
      />

      <div className="neuralTabs" role="tablist" aria-label="Разделы нейросетей">
        {TABS.map((item) => (
          <button
            key={item.id}
            className={`neuralTab${tab === item.id ? " is-active" : ""}`}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "library" ? (
        <section className="neuralSection">
          <div className="neuralSectionHead">
            <div>
              <h2>Библиотека нейросетей</h2>
              <p>Доступные пакеты для подключения к видеопотоку</p>
            </div>
            <span>
              {active.length} из {library.length} подключено
            </span>
          </div>
          <div className="neuralGrid">
            {library.map((item) => {
              const r3d = item.model === "R3D-18";
              return (
              <article key={item.title} className={`neuralCard${item.status === "on" ? " is-on" : ""}`}>
                <div className="neuralCardHead">
                  <div className="neuralCardIcon">
                    <NeuralIcon name={item.icon} />
                  </div>
                  <span className="neuralModel">{r3d ? modelName : item.model}</span>
                </div>
                <h3>{item.title}</h3>
                <p>{item.description}</p>
                <div className="neuralMeta">
                  <span className={`neuralStatus neuralStatus--${item.status}`}>
                    <i />
                    {item.status === "on" ? "Подключено" : "Не подключено"}
                  </span>
                  <span className="neuralCount">{netsLabel(item.nets)}</span>
                </div>
                <button
                  className="neuralAction"
                  type="button"
                  disabled={!r3d || modelBusy || (!canManage && item.status !== "on")}
                  onClick={() => {
                    if (!r3d) return;
                    if (item.status === "on") {
                      document.getElementById("neural-connect")?.scrollIntoView({ behavior: "smooth", block: "start" });
                      return;
                    }
                    const fallback = catalog?.items[0];
                    if (!fallback || !canManage) return;
                    setModelError("");
                    setModelBusy(true);
                    void api
                      .nnConnectModel(fallback.id)
                      .then(setCatalog)
                      .catch((err: Error) => setModelError(err.message))
                      .finally(() => setModelBusy(false));
                  }}
                >
                  {item.status === "on" ? "Настроить" : "Подключить"}
                </button>
              </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {tab === "manage" ? (
        <section className="neuralSection">
          <div className="neuralSectionHead">
            <div>
              <h2>Активные нейросети</h2>
              <p>Пакеты, которые сейчас обрабатывают видеопоток</p>
            </div>
            <span>{active.length} пакетов включено</span>
          </div>
          <div className="neuralManageList">
            {active.map((item) => (
              <article key={item.title} className="neuralManageCard is-on">
                <div className="neuralCardIcon">
                  <NeuralIcon name={item.icon} />
                </div>
                <div className="neuralManageBody">
                  <h3>{item.title}</h3>
                  <p>
                    {item.model === "R3D-18" ? modelName : item.model} · {netsLabel(item.nets)}
                  </p>
                </div>
                <span className="neuralStatus neuralStatus--on">
                  <i />
                  Активна
                </span>
                <button
                  className="neuralAction neuralAction--inline"
                  type="button"
                  onClick={() => document.getElementById("neural-connect")?.scrollIntoView({ behavior: "smooth", block: "start" })}
                >
                  Настройки
                </button>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "scenarios" ? (
        <section className="neuralSection">
          <div className="neuralSectionHead">
            <div>
              <h2>Сценарии автоматизации</h2>
              <p>Реакции системы на события нейросетей</p>
            </div>
            <span>{SCENARIOS.filter((item) => item.active).length} активных</span>
          </div>
          <div className="neuralScenarioList">
            {SCENARIOS.map((scenario) => (
              <article key={scenario.name} className={`neuralScenario${scenario.active ? " is-on" : ""}`}>
                <label className="neuralToggle">
                  <input type="checkbox" defaultChecked={scenario.active} disabled />
                  <span />
                </label>
                <div className="neuralScenarioBody">
                  <h3>{scenario.name}</h3>
                  <p>{scenario.description}</p>
                  <dl className="neuralScenarioMeta">
                    <div>
                      <dt>Триггер</dt>
                      <dd>{scenario.trigger}</dd>
                    </div>
                    <div>
                      <dt>Действие</dt>
                      <dd>{scenario.action}</dd>
                    </div>
                  </dl>
                </div>
                <button className="neuralAction neuralAction--inline" type="button" disabled>
                  Изменить
                </button>
              </article>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
