import type {} from "react";

declare global {
  namespace Cloudflare {
    interface Env {
      ADMIN_PASSWORD?: string;
      GEMINI_API_KEY?: string;
      OLD_MEDIA_ORIGIN?: string;
    }
  }
}

declare module "react" {
  interface DialogHTMLAttributes<T> {
    closedby?: "any" | "closerequest" | "none";
  }
}

export {};
