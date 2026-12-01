"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { RotateCcw, Trash2, X } from "lucide-react";

interface ChantierCorbeilleItem {
  id: string;
  nom: string | null;
  metier: string;
  adresse_chantier: string | null;
  statut: string | null;
  clients: { nom: string; societe: string | null } | null;
}

export default function CorbeilleChantiersModal({
  ouvert,
  onFermer,
  onModifie,
}: {
  ouvert: boolean;
  onFermer: () => void;
  onModifie?: () => void;
}) {
  const [items, setItems] = useState<ChantierCorbeilleItem[]>([]);
  const [chargement, setChargement] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);

  const charger = useCallback(async () => {
    setChargement(true);
    setErreur(null);
    const { data, error } = await supabase
      .from("chantiers")
      .select("id, nom, metier, adresse_chantier, statut, clients(nom, societe)")
      .in("statut", ["corbeille", "supprime"])
      .order("created_at", { ascending: false });

    if (error) {
      setErreur(error.message);
      setItems([]);
    } else {
      setItems((data ?? []) as unknown as ChantierCorbeilleItem[]);
    }
    setChargement(false);
  }, []);

  useEffect(() => {
    if (ouvert) {
      charger();
    }
  }, [ouvert, charger]);

  async function restaurer(id: string) {
    setActionId(id);
    setErreur(null);
    try {
      const res = await fetch(`/api/chantiers/${id}/corbeille`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore" }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        setErreur(json?.error || "Impossible de restaurer le chantier.");
        return;
      }
      await charger();
      onModifie?.();
    } finally {
      setActionId(null);
    }
  }

  async function supprimerDefinitivement(item: ChantierCorbeilleItem) {
    if (
      !confirm(
        `Supprimer définitivement le chantier « ${item.nom || item.id} » ? Cette action est irréversible.`
      )
    ) {
      return;
    }
    setActionId(item.id);
    setErreur(null);
    try {
      const res = await fetch(`/api/chantiers/${item.id}/corbeille`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || json?.error) {
        setErreur(json?.error || "Impossible de supprimer définitivement ce chantier.");
        return;
      }
      await charger();
      onModifie?.();
    } finally {
      setActionId(null);
    }
  }

  if (!ouvert) return null;

  return (
    <div
      className="fixed inset-0 z-[220] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onClick={onFermer}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#27272a] bg-[#18181b] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#27272a] px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-white">Corbeille chantiers</h2>
            <p className="text-xs text-[#a1a1aa]">
              Restaurez un chantier archivé ou supprimez-le définitivement
            </p>
          </div>
          <button
            type="button"
            onClick={onFermer}
            className="rounded-lg p-1.5 text-[#a1a1aa] hover:bg-[#27272a] hover:text-white"
            aria-label="Fermer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
          {erreur && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
              {erreur}
            </div>
          )}

          {chargement ? (
            <p className="py-8 text-center text-xs text-[#a1a1aa]">Chargement...</p>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#a1a1aa]">
              La corbeille des chantiers est vide.
            </p>
          ) : (
            items.map((item) => {
              const clientNom =
                item.clients?.societe || item.clients?.nom || "Client non renseigné";
              const occupe = actionId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-xl border border-[#3f3f46] bg-[#27272a]/70 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-bold text-white">
                        {item.nom || "Chantier sans nom"}
                      </span>
                      <span className="rounded-md border border-[#3f3f46] bg-[#18181b] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                        {item.metier}
                      </span>
                    </div>
                    <p className="truncate text-xs text-[#a1a1aa]">
                      {clientNom}
                      {item.adresse_chantier ? ` · ${item.adresse_chantier}` : ""}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={occupe}
                      onClick={() => restaurer(item.id)}
                      className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Restaurer
                    </button>
                    <button
                      type="button"
                      disabled={occupe}
                      onClick={() => supprimerDefinitivement(item)}
                      className="flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/20 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Supprimer
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
