/**
 * Who is signed in, shared across the whole app.
 *
 * Without context, the current user would have to be passed as a prop
 * through every component between here and the one that needs it.
 */

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, setSessionEndHandler, tokenStore } from "../lib/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  // "checking": there may be a saved token, and only the server knows if it
  // is still good. Without this state the login screen flashes on refresh.
  const [status, setStatus] = useState(tokenStore.get() ? "checking" : "ready");
  const [notice, setNotice] = useState(null);

  const checkSession = useCallback(() => {
    setStatus("checking");
    api
      .me()
      .then((profile) => {
        setUser(profile);
        setStatus("ready");
      })
      .catch((err) => {
        // Only a 401 means the login is bad. Anything else is the server or
        // the network, and signing someone out because of a deploy would be
        // wrong. The token is kept so "Try again" can work.
        setStatus(err.status === 401 ? "ready" : "unreachable");
      });
  }, []);

  useEffect(() => {
    // A token in localStorage proves nothing: it may be expired, or belong
    // to a deleted account. /me is the check.
    if (tokenStore.get()) checkSession();
  }, [checkSession]);

  useEffect(() => {
    setSessionEndHandler(() => {
      setUser(null);
      setNotice("You were signed out after a while away. Sign in to carry on.");
    });
  }, []);

  /** `beforeOpen` runs signed in, but with the login screen still showing. */
  const login = useCallback(async (email, password, beforeOpen) => {
    const { access_token } = await api.login(email, password);
    tokenStore.set(access_token);
    const profile = await api.me();
    await beforeOpen?.();
    setNotice(null);
    setUser(profile);
    return profile;
  }, []);

  const register = useCallback(
    async (payload) => {
      await api.register(payload);
      // Straight in. Typing credentials again right after choosing them is
      // a pointless extra step.
      return login(payload.email, payload.password);
    },
    [login]
  );

  /** Save profile settings, and keep the copy every screen reads in step. */
  const updateProfile = useCallback(async (changes) => {
    const profile = await api.updateMe(changes);
    setUser(profile);
    return profile;
  }, []);

  const logout = useCallback(() => {
    tokenStore.clear();
    sessionStorage.clear(); // the last coach answer lives there
    setNotice(null);
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, status, notice, checkSession, login, register, logout, updateProfile }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  // Fails loudly if a component is rendered outside the provider, instead
  // of reading undefined and breaking somewhere less obvious.
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
}
