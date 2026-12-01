"use client";

import { useState } from "react";
import { useTresorerie, useTresorerieEntreprise } from "@/hooks/useFinance";
import { fmtEuro, fmtDate, calculerMontantTTCFacture, calculerMontantTTCCommande } from "@/lib/financeCalculs";
import { Landmark, AlertTriangle, PenLine } from "lucide-react";

export default function TresorerieWidget() {
  const { factures, achats, masseSalariale, isLoading: tresoLoading } = useTresorerie();
  const { tresorerieActuelle: soldeBancaire, updateTresorerie: updateValeur, isLoading: paramLoading } = useTresorerieEntreprise();

  const [isEditing, setIsEditing] = useState(false);
  const [inputValue, setInputValue] = useState("");
  // O3-B10 : le composant n'avait AUCUN état d'erreur. L'aperçu optimiste du
  // hook faisait qu'un montant non persisté s'affichait comme enregistré, puis
  // disparaissait au rechargement. Un seul message, dans la palette déjà
  // présente dans ce composant (`text-rose-400`) : pas de nouvelle UI.
  const [erreur, setErreur] = useState<string | null>(null);

  const isLoading = tresoLoading || paramLoading;

  if (isLoading) {
    return <div className="animate-pulse h-64 rounded-xl border border-[#27272a] bg-[#18181b]/50"></div>;
  }

  const handleSave = async () => {
    const val = parseFloat(inputValue);
    if (isNaN(val)) return;

    setErreur(null);
    const res = await updateValeur(val);

    // O3-B10 : `updateValeur` distingue désormais succès et échec. L'édition
    // reste OUVERTE et le message est affiché : la saisie n'est jamais
    // présentée comme acquise. Avant, `setIsEditing(false)` s'exécutait
    // inconditionnellement.
    if (!res.ok) {
      setErreur(res.erreur);
      return;
    }

    setIsEditing(false);
  };

  const totalEntrees = factures.reduce((sum, f) => sum + calculerMontantTTCFacture(f), 0);
  const totalSortiesAchats = achats.reduce((sum, a) => sum + calculerMontantTTCCommande(a), 0);
  const estimationUrssaf = masseSalariale * 0.47;
  const totalSorties = totalSortiesAchats + estimationUrssaf;

  const soldeInitial = soldeBancaire ?? 0;
  const soldePrevisionnel = soldeInitial + totalEntrees - totalSorties;
  const enDecouvert = soldePrevisionnel < 0;

  return (
    <div className="rounded-xl border border-[#27272a] bg-[#18181b]/50 flex flex-col h-full">
      <div className="flex items-center gap-3 border-b border-[#27272a] p-4">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-white/5 text-gray-400">
          <Landmark className="h-5 w-5" />
        </div>
        <h2 className="text-lg font-bold text-white">
          Trésorerie prévisionnelle
        </h2>
      </div>

      <div className="flex flex-col gap-4 p-5 flex-1">
        {/* Solde actuel */}
        <div className="flex items-center justify-between">
          <span className="text-sm text-gray-400">Solde actuel</span>
          <div className="flex items-center gap-2">
            {isEditing ? (
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  className="w-24 rounded-md border border-slate-600 bg-transparent px-2 py-1 text-sm text-white outline-none focus:border-[#27272a]"
                  aria-label="Solde actuel"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSave()}
                  autoFocus
                />
                <button
                  onClick={handleSave}
                  className="text-xs rounded-md bg-red-600/20 text-gray-400 px-2 py-1 font-medium hover:bg-red-600/30"
                >
                  OK
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <span className="text-xl font-bold text-white">
                  {soldeBancaire === null ? "—" : fmtEuro(soldeBancaire)}
                </span>
                <button
                  onClick={() => {
                    setInputValue(soldeBancaire === null ? "" : soldeBancaire.toString());
                    setErreur(null);
                    setIsEditing(true);
                  }}
                  className="text-gray-500 hover:text-gray-400 transition-colors"
                  title="Saisir le solde"
                >
                  {soldeBancaire === null ? (
                    <span className="text-xs rounded-md bg-[#18181b] px-2 py-1 text-gray-300 hover:bg-[#18181b]">Saisir</span>
                  ) : (
                    <PenLine className="h-4 w-4" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* O3-B10 : message d'échec de l'écriture.
            Placé HORS du conditionnel `isEditing` : aujourd'hui un échec n'est
            atteignable que depuis une édition restée ouverte, mais si un
            chemin futur signale une erreur alors que l'édition est fermée, le
            message doit malgré tout s'afficher. `text-rose-400` est déjà
            utilisé deux fois dans ce composant : pas de nouvelle UI. */}
        {erreur && (
          <p role="alert" className="text-xs text-rose-400">
            {erreur}
          </p>
        )}

        {/* Flux 30j */}
        <div className="rounded-lg bg-transparent p-3 space-y-3">
          <h3 className="text-xs font-semibold uppercase text-gray-500">Flux à 30 jours</h3>
          
          <div className="space-y-1">
            <div className="flex justify-between text-sm">
              <span className="text-gray-300">Entrées (Factures)</span>
              <span className="text-gray-400 font-medium">+{fmtEuro(totalEntrees)}</span>
            </div>
            {factures.slice(0, 3).map((f) => (
              <div key={f.id} className="flex justify-between text-xs text-gray-500 pl-2 gap-2">
                <span className="truncate max-w-[110px]">{f.client_nom}</span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {f.statut === "payee" && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-red-600/15 px-1.5 py-0.5 text-2xs font-semibold text-gray-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Payée
                    </span>
                  )}
                  <span>{f.echeance ? fmtDate(f.echeance) : ""}</span>
                </span>
              </div>
            ))}
            {factures.length > 3 && (
              <div className="text-xs text-[#a1a1aa] pl-2">...et {factures.length - 3} autre(s)</div>
            )}
          </div>

          <div className="space-y-1 pt-2 border-t border-[#27272a]">
            <div className="flex justify-between text-sm">
              <span className="text-gray-300">Sorties (Achats + URSSAF)</span>
              <span className="text-rose-400 font-medium">-{fmtEuro(totalSorties)}</span>
            </div>
          </div>
        </div>

        <div className="my-1 border-t border-[#27272a]"></div>

        {/* Solde prévisionnel */}
        <div className="flex items-end justify-between">
          <span className="text-sm font-semibold uppercase text-gray-400">
            Solde prévisionnel
          </span>
          <span className={`text-2xl font-bold ${enDecouvert ? 'text-rose-400' : 'text-gray-400'}`}>
            {fmtEuro(soldePrevisionnel)}
          </span>
        </div>

        {/* Alerte */}
        {enDecouvert && (
          <div className="mt-2 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm font-medium text-rose-400">
            <AlertTriangle className="h-5 w-5 flex-shrink-0" />
            <span>Découvert prévisionnel de {fmtEuro(Math.abs(soldePrevisionnel))}</span>
          </div>
        )}
      </div>
    </div>
  );
}
