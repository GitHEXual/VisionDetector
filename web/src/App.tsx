import type { ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { AsciiBackground } from "./components/AsciiBackground";
import { SiteCursor } from "./components/SiteCursor";
import { SessionProvider, useSession } from "./auth/session";
import { AuthPage } from "./pages/AuthPage";
import { CamerasPage } from "./pages/CamerasPage";
import { ArchivePage } from "./pages/ArchivePage";
import { NeuralPage } from "./pages/NeuralPage";
import { EventsPage } from "./pages/EventsPage";

function Guard({ children }: { children: ReactNode }) {
  const { user, ready } = useSession();
  if (!ready) return null;
  if (!user) return <Navigate to="/" replace />;
  return children;
}

export default function App() {
  return (
    <SessionProvider>
      <AsciiBackground />
      <SiteCursor />
      <Routes>
        <Route path="/" element={<AuthPage />} />
        <Route
          path="/cameras"
          element={
            <Guard>
              <CamerasPage />
            </Guard>
          }
        />
        <Route
          path="/archive"
          element={
            <Guard>
              <ArchivePage />
            </Guard>
          }
        />
        <Route path="/analytics" element={<Navigate to="/cameras" replace />} />
        <Route
          path="/neural"
          element={
            <Guard>
              <NeuralPage />
            </Guard>
          }
        />
        <Route
          path="/events"
          element={
            <Guard>
              <EventsPage />
            </Guard>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </SessionProvider>
  );
}
