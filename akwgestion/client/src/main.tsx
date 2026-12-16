import { QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import { trpc } from "./lib/trpc";
import { akwQueryClient } from "./akw/query";
import { akwCsrfHeaders } from "./akw/session";
import "./index.css";

const trpcClient = trpc.createClient({
  links: [httpBatchLink({
    url: "/api/trpc",
    transformer: superjson,
    headers: () => akwCsrfHeaders(),
    fetch(input, init) {
      return globalThis.fetch(input, { ...(init ?? {}), credentials: "include" });
    },
  })],
});

createRoot(document.getElementById("root")!).render(<trpc.Provider client={trpcClient} queryClient={akwQueryClient}><QueryClientProvider client={akwQueryClient}><App /></QueryClientProvider></trpc.Provider>);
