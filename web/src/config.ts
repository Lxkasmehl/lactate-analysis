import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export interface Operator { name: string; address: string[]; email: string }
export interface StravaStatus { status: "pending" | "open" | "full"; used: number; capacity: number }
export interface Config { registrationOpen: boolean; operator: Operator | null; mailProvider: string | null; strava?: StravaStatus }

export function useConfig() {
  return useQuery({ queryKey: ["config"], queryFn: () => api<Config>("/api/config"), staleTime: Infinity });
}

/** Invite link opened before signing in: remembered (also across tabs, e.g. the confirmation mail) until signed in. */
const INVITE_KEY = "lactate.coachInvite";
export const rememberInvite = (token: string) => localStorage.setItem(INVITE_KEY, token);
/** Sent along when signing up, so the confirmation link carries it (works on another device too). */
export const peekInvite = () => localStorage.getItem(INVITE_KEY);
export const takeInvite = () => {
  const t = localStorage.getItem(INVITE_KEY);
  localStorage.removeItem(INVITE_KEY);
  return t;
};
