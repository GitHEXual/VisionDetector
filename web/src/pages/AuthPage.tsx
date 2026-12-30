import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { EyeLogo } from "../components/EyeLogo";
import { useSession } from "../auth/session";
import "./auth.css";

export function AuthPage() {
  const navigate = useNavigate();
  const { user, ready, login } = useSession();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  if (ready && user) return <Navigate to="/cameras" replace />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setPending(true);
    try {
      await login(username, password);
      navigate("/cameras", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Не удалось выполнить вход");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="shell">
      <header className="chrome">
        <div />
        <div>Вход</div>
      </header>

      <section className="stage">
        <div className="copy">
          <EyeLogo to="/" />
          <div className="kicker">Доступ</div>
          <h1 className="title">
            Войдите
            <br />в <em>систему</em>
          </h1>
          <p className="lead">Логин и пароль открывают кабинет диспетчера. Сессия хранится на сервере.</p>
        </div>

        <div className="panel">
          <form className="form" onSubmit={onSubmit} noValidate>
            <label className="field">
              <span>Логин</span>
              <input
                type="text"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                autoComplete="username"
                placeholder="username"
                spellCheck={false}
              />
            </label>
            <label className="field">
              <span>Пароль</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                placeholder="Пароль"
              />
            </label>
            {error && <p className="error">{error}</p>}
            <button className="submit" type="submit" disabled={pending}>
              {pending ? "Секунду…" : "Войти"}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
