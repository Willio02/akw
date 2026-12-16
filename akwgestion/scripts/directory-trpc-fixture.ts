// UI control boundary only. Never imported by the application build.
import { useEffect, useState } from "react";
import { emptyPartyData } from "../shared/parties";
import { emptyArticleData } from "../shared/catalog";
const g = window as any;
const base = {
  version: 1,
  archived: false,
  createdBy: 1,
  updatedBy: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
};
export const stores: Record<string, any[]> = {
  client: [
    {
      ...base,
      id: "90000000-0000-4000-8000-000000000001",
      type: "client",
      reference: "CLI-LOCAL",
      data: {
        ...emptyPartyData(),
        name: "Client de contrôle",
        address: "Adresse client de contrôle",
      },
    },
  ],
  supplier: [
    {
      ...base,
      id: "90000000-0000-4000-8000-000000000002",
      type: "supplier",
      reference: "FOU-LOCAL",
      data: { ...emptyPartyData(), name: "Fournisseur de contrôle" },
    },
  ],
  article: [
    {
      ...base,
      id: "90000000-0000-4000-8000-000000000003",
      reference: "ART-LOCAL",
      data: {
        ...emptyArticleData(),
        name: "Gants du catalogue",
        unit: "paire",
        buyPrice: 700,
        sellPrice: 1500,
      },
    },
    {
      ...base,
      id: "90000000-0000-4000-8000-000000000004",
      reference: "ART-SANS-PRIX",
      data: { ...emptyArticleData(), name: "Article sans prix", unit: "pièce" },
    },
  ],
};
g.directoryStores = stores;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());
function query(key: string, input: any, enabled = true) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const callback = () => refresh(x => x + 1);
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
    };
  }, []);
  return {
    data: enabled
      ? stores[key].filter(x => x.archived === Boolean(input?.archived))
      : undefined,
    isLoading: false,
    isPending: false,
    error: null,
    refetch: async () => emit(),
  };
}
function mutation(
  kind: "party" | "article",
  archive: boolean,
  options: any = {}
) {
  const [isPending, setPending] = useState(false),
    [error, setError] = useState<any>(null);
  const mutate = async (input: any) => {
    setPending(true);
    setError(null);
    options.onMutate?.(input);
    try {
      if (g.pauseDirectorySave)
        await new Promise(resolve => {
          g.releaseDirectorySave = resolve;
        });
      if (g.failDirectorySave) {
        g.failDirectorySave = false;
        throw new Error("Erreur de contrôle simulée : saisie conservée.");
      }
      const key = kind === "party" ? input.type : "article",
        list = stores[key];
      let row = list.find(x => x.id === input.id);
      if (!row) {
        row = {
          ...base,
          id: `local-${key}-${list.length + 1}`,
          reference: `LOCAL-${list.length + 1}`,
          ...(kind === "party" ? { type: key } : {}),
          data: input.data,
        };
        list.push(row);
      } else {
        row.data = input.data || row.data;
        row.version++;
        row.archived = archive;
      }
      emit();
      await options.onSuccess?.(archive ? { success: true } : row, input);
    } catch (e) {
      setError(e);
      options.onError?.(e);
    } finally {
      setPending(false);
    }
  };
  return {
    mutate,
    mutateAsync: mutate,
    isPending,
    error,
    reset: () => setError(null),
  };
}
export const trpc: any = {
  parties: {
    list: {
      useQuery: (input: any, options: any) =>
        query(input.type, input, options?.enabled !== false),
    },
    save: { useMutation: (o: any) => mutation("party", false, o) },
    archive: { useMutation: (o: any) => mutation("party", true, o) },
  },
  catalog: {
    list: {
      useQuery: (input: any, options: any) =>
        query("article", input, options?.enabled !== false),
    },
    save: { useMutation: (o: any) => mutation("article", false, o) },
    archive: { useMutation: (o: any) => mutation("article", true, o) },
  },
  useUtils: () => ({
    parties: { list: { invalidate: async () => emit() } },
    catalog: { list: { invalidate: async () => emit() } },
  }),
};
