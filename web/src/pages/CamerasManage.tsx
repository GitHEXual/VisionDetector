import { useMemo, useState, type FormEvent } from "react";
import { api, type PublicCamera } from "../api/client";
import { appUrl } from "../api/prefix";

type CameraStatus = "online" | "offline" | "alarm";

const statusLabel: Record<CameraStatus, string> = {
  online: "Online",
  offline: "Offline",
  alarm: "Alarm",
};

function cameraStatus(camera: PublicCamera): CameraStatus {
  if (!camera.has_stream && !camera.has_rtsp && !camera.flussonic_stream) return "offline";
  return "online";
}

function cameraCode(camera: PublicCamera) {
  return camera.id.toUpperCase();
}

function cameraLocation(camera: PublicCamera) {
  return camera.protect_id != null ? `Объект ${camera.protect_id}` : "Без объекта";
}

type CamerasManageProps = {
  cameras: PublicCamera[];
  onClose: () => void;
  onChanged: () => Promise<void>;
};

export function CamerasManage({ cameras, onClose, onChanged }: CamerasManageProps) {
  const protectIds = useMemo(() => {
    const ids = new Set<number>();
    for (const camera of cameras) {
      if (camera.protect_id != null) ids.add(camera.protect_id);
    }
    if (ids.size === 0) ids.add(1);
    return [...ids].sort((a, b) => a - b);
  }, [cameras]);

  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [protectId, setProtectId] = useState(String(protectIds[0] ?? 1));
  const [stream, setStream] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const [pending, setPending] = useState(false);
  const [previewTick, setPreviewTick] = useState(Date.now());
  const [previewFailed, setPreviewFailed] = useState(false);

  const nextCodeHint = `cam-${String(cameras.length + 1).padStart(2, "0")}`;
  const previewCamera = editing ? cameras.find((camera) => camera.id === editing) : null;
  const previewStatus: CameraStatus = previewCamera ? (previewFailed ? "offline" : cameraStatus(previewCamera)) : "offline";

  const resetForm = () => {
    setEditing(null);
    setName("");
    setCode("");
    setProtectId(String(protectIds[0] ?? 1));
    setStream("");
    setLat("");
    setLng("");
    setRecording(false);
    setError("");
    setPreviewFailed(false);
    setPreviewTick(Date.now());
  };

  const fillFromCamera = (camera: PublicCamera) => {
    setEditing(camera.id);
    setName(camera.name);
    setCode(camera.id);
    setProtectId(String(camera.protect_id ?? protectIds[0] ?? 1));
    setStream("");
    setLat(camera.lat != null ? String(camera.lat) : "");
    setLng(camera.lng != null ? String(camera.lng) : "");
    setRecording(camera.recording_enabled);
    setError("");
    setPreviewFailed(false);
    setPreviewTick(Date.now());
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setPending(true);
    const payload = {
      id: (code.trim() || nextCodeHint).toLowerCase(),
      name: name.trim(),
      rtsp_url: stream.trim(),
      protect_id: Number(protectId),
      lat: lat ? Number(lat) : undefined,
      lng: lng ? Number(lng) : undefined,
      recording_enabled: recording,
    };
    const action = editing ? api.updateCamera(editing, payload) : api.createCamera(payload);
    void action
      .then(async () => {
        resetForm();
        await onChanged();
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setPending(false));
  };

  const onToggleRecording = (camera: PublicCamera) => {
    setListError("");
    void api
      .updateCamera(camera.id, { recording_enabled: !camera.recording_enabled })
      .then(onChanged)
      .catch((err: Error) => setListError(err.message));
  };

  const onDelete = () => {
    if (!editing) return;
    setPending(true);
    void api
      .deleteCamera(editing)
      .then(async () => {
        resetForm();
        await onChanged();
      })
      .catch((err: Error) => setError(err.message))
      .finally(() => setPending(false));
  };

  return (
    <div className="dashManageOverlay">
      <section className="dashAdd">
        <div className="dashAddPanel">
          <div className="dashAddIntro">
            <div className="dashSideEyebrow">Камеры</div>
            <h2 className="dashAddTitle">{editing ? "Редактирование камеры" : "Добавление камеры"}</h2>
            <p className="dashAddText">
              Укажите параметры источника и объект. Камера появится в сетке мониторинга сразу после сохранения.
            </p>
          </div>

          <form className="dashAddForm" onSubmit={onSubmit}>
            <label className="dashField">
              <span>Название</span>
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="КПП · въезд"
                spellCheck={false}
                autoFocus
              />
            </label>

            <div className="dashFieldRow">
              <label className="dashField">
                <span>Код</span>
                <input
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder={nextCodeHint}
                  spellCheck={false}
                  disabled={Boolean(editing)}
                />
              </label>

              <label className="dashField">
                <span>Объект</span>
                <input
                  value={protectId}
                  onChange={(event) => setProtectId(event.target.value)}
                  placeholder="1"
                  spellCheck={false}
                />
              </label>
            </div>

            <label className="dashField">
              <span>Поток</span>
              <input
                value={stream}
                onChange={(event) => setStream(event.target.value)}
                placeholder="rtsp://192.168.0.10:554/stream1"
                spellCheck={false}
              />
            </label>

            <div className="dashFieldRow">
              <label className="dashField">
                <span>Широта</span>
                <input value={lat} onChange={(event) => setLat(event.target.value)} placeholder="54.71955" spellCheck={false} />
              </label>
              <label className="dashField">
                <span>Долгота</span>
                <input value={lng} onChange={(event) => setLng(event.target.value)} placeholder="20.5082" spellCheck={false} />
              </label>
            </div>

            <label className="dashField">
              <span>Запись архива</span>
              <select value={recording ? "1" : "0"} onChange={(event) => setRecording(event.target.value === "1")}>
                <option value="0">Выключена</option>
                <option value="1">Включена</option>
              </select>
            </label>

            {error ? <div className="dashFormError">{error}</div> : null}

            <div className="dashAddActions">
              <button className="dashGhost" type="button" onClick={onClose}>
                К мониторингу
              </button>
              {editing ? (
                <button className="dashGhost" type="button" onClick={onDelete} disabled={pending}>
                  Удалить
                </button>
              ) : null}
              <button className="dashPrimary" type="submit" disabled={pending}>
                {pending ? "Сохранение…" : editing ? "Сохранить" : "Добавить камеру"}
              </button>
            </div>
          </form>
        </div>

        <aside className="dashAddAside">
          <div className="dashAddPreview">
            <div className="dashSideEyebrow">Превью</div>
            <article className={`cameraTile cameraTile--${previewStatus}`}>
              <div className={`cameraTileFeed${previewCamera && !previewFailed ? " is-live" : ""}`} aria-hidden>
                {previewCamera ? (
                  <img
                    src={appUrl(`/cameras/api/${previewCamera.id}/snapshot?t=${previewTick}`)}
                    alt=""
                    onLoad={() => setPreviewFailed(false)}
                    onError={() => setPreviewFailed(true)}
                  />
                ) : null}
                <div className="cameraTileNoise" />
                <div className="cameraTileMark">NO SIGNAL</div>
              </div>
              <footer className="cameraTileMeta">
                <div>
                  <div className="cameraTileName">{name.trim() || "Новая камера"}</div>
                  <div className="cameraTileCode">
                    {(code.trim() || nextCodeHint).toUpperCase()} ·{" "}
                    {protectId.trim() ? `Объект ${protectId.trim()}` : "Объект"}
                  </div>
                  <div className="cameraTileStream">{stream.trim() || (previewCamera?.has_stream ? "Поток подключён" : "Поток не указан")}</div>
                </div>
                <span className={`cameraTileStatus cameraTileStatus--${previewStatus}`}>
                  <i aria-hidden />
                  {statusLabel[previewStatus]}
                </span>
              </footer>
            </article>
          </div>

          <div className="dashCameraManage">
            <div className="dashCameraManageHead">
              <div className="dashSideEyebrow">Список</div>
              <strong>{String(cameras.length).padStart(2, "0")}</strong>
            </div>

            {listError ? <div className="dashFormError">{listError}</div> : null}

            <ul className="dashCameraManageList">
              {cameras.map((camera) => {
                const enabled = camera.recording_enabled;
                const status = cameraStatus(camera);
                return (
                  <li key={camera.id} className={`dashCameraManageItem${enabled ? "" : " is-disabled"}`}>
                    <button type="button" className="dashCameraManageMain" onClick={() => fillFromCamera(camera)}>
                      <div className="dashCameraManageName">{camera.name}</div>
                      <div className="dashCameraManageMeta">
                        {cameraCode(camera)} · {cameraLocation(camera)}
                        {camera.has_stream ? " · поток" : ""}
                      </div>
                    </button>
                    <span className={`cameraTileStatus cameraTileStatus--${status}`}>
                      <i aria-hidden />
                      {enabled ? statusLabel[status] : "Off"}
                    </span>
                    <button
                      type="button"
                      className={enabled ? "dashCameraDisable" : "dashCameraEnable"}
                      onClick={() => onToggleRecording(camera)}
                    >
                      {enabled ? "Отключить" : "Включить"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </aside>
      </section>
    </div>
  );
}
