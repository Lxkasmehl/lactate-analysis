import { useQuery, useQueryClient } from "@tanstack/react-query";
import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
import { api, ApiError, type User } from "./api";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return (await api<{ user: User }>("/api/auth/me")).user;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export function useSetUser() {
  const qc = useQueryClient();
  return (user: User | null) => {
    // Signing out: mark "me" as signed out first (the page watches that query, so it switches to the sign-in screen
    // at once), then drop everything else that belonged to the account. Clearing "me" itself would leave the page
    // watching a removed query until a reload.
    qc.setQueryData(["me"], user);
    if (user === null) qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
  };
}

export async function passkeyLogin(): Promise<User> {
  const options = await api<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("/api/auth/passkeys/login/options", { method: "POST" });
  const credential = await startAuthentication({ optionsJSON: options });
  return (await api<{ user: User }>("/api/auth/passkeys/login", { method: "POST", json: { credential } })).user;
}

export async function passkeyRegister(name: string): Promise<void> {
  const options = await api<Parameters<typeof startRegistration>[0]["optionsJSON"]>("/api/auth/passkeys/register/options", { method: "POST" });
  const credential = await startRegistration({ optionsJSON: options });
  await api("/api/auth/passkeys/register", { method: "POST", json: { credential, name } });
}
