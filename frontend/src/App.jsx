/** Routing, and the gate in front of it. */

import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import Shell from "./components/Shell";
import { Loading, Problem } from "./components/ui";
import { AuthProvider, useAuth } from "./context/AuthContext";
import Auth from "./pages/Auth";
import Coach from "./pages/Coach";
import Hevy from "./pages/Hevy";
import LogWorkout from "./pages/LogWorkout";
import Progress from "./pages/Progress";
import Today from "./pages/Today";

function Gate() {
  const { user, status, checkSession } = useAuth();

  if (status !== "ready") {
    return (
      <div className="flex min-h-dvh items-center justify-center px-6">
        {status === "checking" ? (
          <Loading label="Opening LiftSync" />
        ) : (
          <Problem error="LiftSync can't be reached right now." onRetry={checkSession} />
        )}
      </div>
    );
  }

  // The address is left alone, so signing in returns to the same page.
  if (!user) return <Auth />;

  return (
    <Routes>
      <Route element={<Shell />}>
        <Route path="/" element={<Today />} />
        <Route path="/progress" element={<Progress />} />
        <Route path="/coach" element={<Coach />} />
        <Route path="/log" element={<LogWorkout />} />
        <Route path="/hevy" element={<Hevy />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    // By default the router treats an address change as low priority. Today
    // keeps its day in the address, so holding an arrow key would lose steps:
    // each press would read a day that hadn't updated yet.
    <BrowserRouter useTransitions={false}>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </BrowserRouter>
  );
}
