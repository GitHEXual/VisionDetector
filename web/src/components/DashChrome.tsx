import { NavLink } from "react-router-dom";
import { EyeLogo } from "./EyeLogo";
import { useSession } from "../auth/session";
import { appUrl } from "../api/prefix";
import "../pages/dashboard.css";

const NAV_ITEMS = [
  { to: "/cameras", label: "Камеры", perm: "camera.view" },
  { to: "/archive", label: "Архив", perm: "archive.view" },
  { to: "/events", label: "События", perm: "events.view" },
  { to: "/neural", label: "Нейросети", perm: "analytics.view" },
] as const;

type DashChromeProps = {
  kicker: string;
  title: string;
};

export function DashChrome({ kicker, title }: DashChromeProps) {
  const { user, logout, can } = useSession();
  if (!user) return null;
  return (
    <header className="dashChrome">
      <div className="dashBrand">
        <EyeLogo to="/cameras" size="sm" />
        <div className="dashBrandMeta">
          <div className="dashKicker">{kicker}</div>
          <div className="dashTitle">{title}</div>
        </div>
      </div>

      <nav className="dashNav" aria-label="Разделы">
        {NAV_ITEMS.filter((item) => can(item.perm)).map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) => `dashNavLink${isActive ? " is-active" : ""}`}
          >
            {item.label}
          </NavLink>
        ))}
      </nav>

      <div className="dashChromeRight">
        <div className="dashAccount">
          <div className="dashAccountAvatar" aria-hidden>
            {(user.username.trim().slice(0, 1) || "?").toUpperCase()}
          </div>
          <div className="dashAccountMeta">
            <span className="dashAccountName">{user.username}</span>
            <span className="dashAccountLogin">{user.role}</span>
          </div>
          <button
            className="dashLogout"
            type="button"
            onClick={() => {
              void logout().then(() => window.location.assign(appUrl("/")));
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden>
              <path
                d="M10 5H6.8C5.8 5 5 5.8 5 6.8v10.4C5 18.2 5.8 19 6.8 19H10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <path
                d="M10 12h9m0 0-3.2-3.2M19 12l-3.2 3.2"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Выйти
          </button>
        </div>
      </div>
    </header>
  );
}
