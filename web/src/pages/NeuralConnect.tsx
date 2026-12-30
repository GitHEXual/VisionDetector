import { useMemo, useRef, useState, type DragEvent, type FormEvent } from "react";
import { api, type NnModel, type NnModelsPayload } from "../api/client";

const SOURCE_LABEL: Record<NnModel["source"], string> = {
  builtin: "Базовая",
  trained: "Обученная",
  uploaded: "Загружена",
};

function sizeLabel(bytes: number) {
  if (!bytes) return "—";
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

type NeuralConnectProps = {
  catalog: NnModelsPayload | null;
  canManage: boolean;
  busy: boolean;
  error: string;
  onCatalog: (next: NnModelsPayload) => void;
  onBusy: (busy: boolean) => void;
  onError: (error: string) => void;
};

export function NeuralConnect({ catalog, canManage, busy, error, onCatalog, onBusy, onError }: NeuralConnectProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [drag, setDrag] = useState(false);
  const items = catalog?.items ?? [];
  const activeId = catalog?.connected ? catalog.active_id : null;
  const connected = Boolean(catalog?.connected && catalog.active);

  const fileHint = useMemo(() => {
    if (!file) return "Перетащите файл .pt или выберите его на диске";
    return `${file.name} · ${sizeLabel(file.size)}`;
  }, [file]);

  const pickFile = (next: File | null) => {
    onError("");
    if (!next) {
      setFile(null);
      return;
    }
    if (!next.name.toLowerCase().endsWith(".pt")) {
      onError("Нужен файл обученной модели .pt");
      return;
    }
    setFile(next);
    if (!name.trim()) setName(next.name.replace(/\.pt$/i, ""));
  };

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setDrag(false);
    if (!canManage || busy) return;
    pickFile(event.dataTransfer.files[0] ?? null);
  };

  const run = async (action: () => Promise<NnModelsPayload>) => {
    onError("");
    onBusy(true);
    try {
      onCatalog(await action());
    } catch (err) {
      onError(err instanceof Error ? err.message : "Не удалось выполнить действие");
    } finally {
      onBusy(false);
    }
  };

  const onUpload = (event: FormEvent, connect: boolean) => {
    event.preventDefault();
    if (!file) {
      onError("Выберите файл обученной модели");
      return;
    }
    void run(async () => {
      const payload = await api.nnUploadModel(file, name.trim() || file.name.replace(/\.pt$/i, ""), connect);
      setFile(null);
      setName("");
      if (inputRef.current) inputRef.current.value = "";
      return payload;
    });
  };

  return (
    <section className="neuralConnect" id="neural-connect">
      <div className="neuralSectionHead">
        <div>
          <h2>Подключение модели</h2>
          <p>Загрузите обученный чекпоинт R3D-18 и включите его в распознавание на камерах</p>
        </div>
        <span>{connected ? `${catalog?.active?.name} подключена` : "модель отключена"}</span>
      </div>

      <div className="neuralConnectGrid">
        <form className="neuralDropCard" onSubmit={(event) => onUpload(event, true)}>
          <label
            className={`neuralDrop${drag ? " is-drag" : ""}${file ? " is-ready" : ""}`}
            onDragEnter={(event) => {
              event.preventDefault();
              if (canManage) setDrag(true);
            }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={() => setDrag(false)}
            onDrop={onDrop}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".pt,application/octet-stream"
              disabled={!canManage || busy}
              onChange={(event) => pickFile(event.target.files?.[0] ?? null)}
            />
            <span className="neuralDropKicker">Чекпоинт PyTorch</span>
            <strong>{file ? "Файл выбран" : "Загрузить обученную модель"}</strong>
            <em>{fileHint}</em>
          </label>

          <label className="neuralField">
            <span>Название</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="R3D-18 · смена"
              disabled={!canManage || busy}
              spellCheck={false}
            />
          </label>

          {error ? <div className="neuralFormError">{error}</div> : null}

          <div className="neuralConnectActions">
            <button className="neuralAction" type="button" disabled={!canManage || busy || !file} onClick={(event) => onUpload(event, false)}>
              {busy ? "Проверка…" : "Сохранить"}
            </button>
            <button className="neuralAction neuralAction--primary" type="submit" disabled={!canManage || busy || !file}>
              {busy ? "Подключение…" : "Загрузить и подключить"}
            </button>
          </div>
          {!canManage ? <p className="neuralConnectHint">Подключать модели может оператор или администратор.</p> : null}
        </form>

        <div className="neuralModelList">
          {items.length === 0 ? <div className="neuralEmpty">Сохранённых моделей пока нет</div> : null}
          {items.map((item) => {
            const isActive = activeId === item.id;
            return (
              <article key={item.id} className={`neuralModelRow${isActive ? " is-on" : ""}`}>
                <div className="neuralModelRowBody">
                  <div className="neuralModelRowTop">
                    <h3>{item.name}</h3>
                    <span>{SOURCE_LABEL[item.source]}</span>
                  </div>
                  <p>
                    {item.filename} · {sizeLabel(item.size)} · классы fight / fall / fire
                  </p>
                </div>
                <span className={`neuralStatus${isActive ? " neuralStatus--on" : ""}`}>
                  <i />
                  {isActive ? "Подключена" : "Не подключена"}
                </span>
                <div className="neuralModelRowActions">
                  {isActive ? (
                    <button
                      className="neuralAction neuralAction--inline"
                      type="button"
                      disabled={!canManage || busy}
                      onClick={() => void run(() => api.nnDisconnectModel())}
                    >
                      Отключить
                    </button>
                  ) : (
                    <button
                      className="neuralAction neuralAction--inline neuralAction--primary"
                      type="button"
                      disabled={!canManage || busy}
                      onClick={() => void run(() => api.nnConnectModel(item.id))}
                    >
                      Подключить
                    </button>
                  )}
                  {item.source === "uploaded" ? (
                    <button
                      className="neuralAction neuralAction--inline"
                      type="button"
                      disabled={!canManage || busy || isActive}
                      onClick={() => void run(() => api.nnDeleteModel(item.id))}
                    >
                      Удалить
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
