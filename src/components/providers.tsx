"use client";

import { ThemeProvider } from "next-themes";
import { Toaster } from "sonner";

import { QueryProvider } from "@/components/query-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { UpdateNotice } from "@/components/update/update-notice";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem={false}
      storageKey="pm-tu-theme"
      disableTransitionOnChange
    >
      <QueryProvider>
        <TooltipProvider delay={200}>
          {children}
          <Toaster
            position="bottom-right"
            richColors
            closeButton
            toastOptions={{
              className: "font-sans",
            }}
          />
          <UpdateNotice />
        </TooltipProvider>
      </QueryProvider>
    </ThemeProvider>
  );
}
