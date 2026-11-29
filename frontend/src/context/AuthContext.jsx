import { useEffect, useState, useCallback } from 'react';
import axios from 'axios';
import { setAccessToken as setAxiosToken, subscribeToToken, refreshAccessToken, endSession } from '../api/axios';

import { AuthContext } from './authContext.js';

export const AuthProvider = ({ children }) => {
  const [accessToken, setAccessToken] = useState(null);
  const [loading, setLoading] = useState(true);

  const updateAccessToken = useCallback((token) => {
    setAxiosToken(token);
  }, []);

  useEffect(() => subscribeToToken(setAccessToken), []);

  const login = async (email, password) => {
    const res = await axios.post(
      `${import.meta.env.VITE_BACKEND_URL}/auth/login`,
      { email, password },
      { withCredentials: true }
    );
    updateAccessToken(res.data.accessToken);
    return res.data;
  };

  /**
   * Public self-serve registration and the demo shortcut are intentionally
   * absent. Workspaces are provisioned from the platform console; people who
   * need an account are sent to contact sales or join through an invitation.
   */
  const acceptInvite = async ({ token, name, password }) => {
    const res = await axios.post(
      `${import.meta.env.VITE_BACKEND_URL}/auth/accept-invite`,
      { token, name, password },
      { withCredentials: true }
    );
    updateAccessToken(res.data.accessToken);
    return res.data;
  };

  const logout = async () => {
    await endSession();
  };

  useEffect(() => {
    let mounted = true;
    refreshAccessToken().catch(() => {}).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, []);

  return (
    <AuthContext.Provider
      value={{
        accessToken,
        setAccessToken: updateAccessToken,
        loading,
        login,
        acceptInvite,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
