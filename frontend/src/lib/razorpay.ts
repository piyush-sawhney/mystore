/**
 * Razorpay Checkout loader and shared types.
 *
 * The script is loaded once from Razorpay's CDN (never self-hosted) and reused
 * by every checkout in the session. The Key Secret never reaches this file -
 * only the public Key ID does.
 */

export interface RazorpaySuccess {
  razorpay_payment_id: string;
  razorpay_order_id?: string;
  razorpay_subscription_id?: string;
  razorpay_signature: string;
}

export interface RazorpayOptions {
  key: string;
  amount?: number;
  currency?: string;
  name: string;
  description?: string;
  image?: string;
  order_id?: string;
  subscription_id?: string;
  prefill?: { name?: string | null; email?: string | null; contact?: string | null };
  notes?: Record<string, string>;
  theme?: { color?: string };
  retry?: { enabled?: boolean };
  timeout?: number;
  modal?: { ondismiss?: () => void; escape?: boolean; backdropclose?: boolean };
  handler?: (response: RazorpaySuccess) => void;
}

interface RazorpayInstance {
  open: () => void;
  close: () => void;
  on: (event: string, handler: (response: unknown) => void) => void;
}

type RazorpayConstructor = new (options: RazorpayOptions) => RazorpayInstance;

declare global {
  interface Window {
    Razorpay?: RazorpayConstructor;
  }
}

let scriptPromise: Promise<boolean> | null = null;

export function loadRazorpay(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  scriptPromise ??= new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      "script[data-razorpay-checkout]",
    );
    if (existing) {
      existing.addEventListener("load", () => resolve(Boolean(window.Razorpay)), {
        once: true,
      });
      existing.addEventListener("error", () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.dataset.razorpayCheckout = "true";
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => {
      scriptPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export function openRazorpay(options: RazorpayOptions): RazorpayInstance | null {
  if (!window.Razorpay) return null;
  const instance = new window.Razorpay(options);
  instance.open();
  return instance;
}

export function isTestKey(key: string | null | undefined): boolean {
  return Boolean(key?.startsWith("rzp_test_"));
}
