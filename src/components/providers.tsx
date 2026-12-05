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
      // A stored Light / Dark choice (pm-tu-theme) is kept; people who never
      // picked one follow the device. Profile → Theme → System opts back in.
      defaultTheme="system"
      enableSystem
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
