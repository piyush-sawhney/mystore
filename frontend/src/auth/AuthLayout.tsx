import { Outlet } from "react-router-dom";

import { PasskeyPrompt } from "../features/auth/PasskeyPrompt";
import { AuthProvider } from "./AuthProvider";

/** Lazily-loaded layout so the public storefront never downloads auth code. */
export function AuthLayout() {
  return (
    <AuthProvider>
      <Outlet />
      <PasskeyPrompt />
    </AuthProvider>
  );
}
