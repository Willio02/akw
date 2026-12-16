import { QueryClient } from "@tanstack/react-query";

export const akwQueryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 5000, refetchOnWindowFocus: true, retry: 1 },
  },
});
