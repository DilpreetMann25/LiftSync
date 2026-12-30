import { useMemo } from "react";
import { makeUnits } from "../lib/units";
import { useAuth } from "./AuthContext";

/** The signed-in lifter's units. Switching changes every screen at once. */
export function useUnits() {
  const { user } = useAuth();
  return useMemo(() => makeUnits(user?.units), [user?.units]);
}
