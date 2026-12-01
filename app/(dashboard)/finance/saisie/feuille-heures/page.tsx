"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { TablesInsert } from "@/types/supabase";
import { UserPlus, Save, ChevronDown, ChevronUp } from "lucide-react";
import { METIER_BADGE_CONFIG, normaliserMetierCode } from "@/lib/metierBadge";
import {
  AlerteIntemperiePointage,
  calculerIndemnitesPointage,
  deduireHeuresARattraper,
  useArretIntemperieJour,
  type TypeHeurePointage,
} from "@/components/AlerteIntemperiePointage";

type Chantier = { id: string; nom: string | null; metier?: string | null };
type Ouvrier = {
  id: string;
  full_name: string;
  qualification: string | null;
  statut_emploi: string | null;
};

type LigneSaisie = {
  ouvrier_id: string;
  heures: number;
  type_heure: TypeHeurePointage;
  coche: boolean;
};

export default function FeuilleHeuresPage() {
  const [chantiers, setChantiers] = useState<Chantier[]>([]);
  const [ouvriers, setOuvriers] = useState<Ouvrier[]>([]);
  const [chantierId, setChantierId] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [tauxHoraire, setTauxHoraire] = useState(28.5);
  const [panierBase, setPanierBase] = useState(10.5);
  const [transportBase, setTransportBase] = useState(8.0);
  const [trajetBase, setTrajetBase] = useState(6.0);
  const [lignes, setLignes] = useState<Record<string, LigneSaisie>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const { rapportArrete } = useArretIntemperieJour(chantierId, date);
  const indemnitesCalculees = calculerIndemnitesPointage(
    { panier: panierBase, transport: transportBase, trajet: trajetBase },
    rapportArrete
  );

  // Formulaire ajout ouvrier
  const [formOuvrierOuvert, setFormOuvrierOuvert] = useState(false);
  const [nouveauNom, setNouveauNom] = useState("");
  const [nouvelleQualif, setNouvelleQualif] = useState("");
  const [nouveauStatut, setNouveauStatut] = useState<"gerant_tns" | "salarie" | "interimaire">("salarie");
  const [agenceInterim, setAgenceInterim] = useState("");
  const [typeContratInterim, setTypeContratInterim] = useState<"delegation" | "gestion">("delegation");
  const [tauxHoraireBrut, setTauxHoraireBrut] = useState(14.5);
  const [coefficientAgence, setCoefficientAgence] = useState(2.05);
  const [ajoutEnCours, setAjoutEnCours] = useState(false);

  async function chargerDonnees() {
    setIsLoading(true);
    const [{ data: cData }, { data: oData }] = await Promise.all([
      supabase.from("chantiers").select("id, nom, metier").neq("statut", "termine"),
      supabase.from("profiles").select("id, full_name, qualification, statut_emploi").order("full_name"),
    ]);
    if (cData) {
      setChantiers(cData);
      if (!chantierId && cData.length > 0) setChantierId(cData[0].id);
    }
    if (oData) {
      setOuvriers(oData);
      const initial: Record<string, LigneSaisie> = {};
      oData.forEach((o: Ouvrier) => {
        initial[o.id] = { ouvrier_id: o.id, heures: 7, type_heure: "productive", coche: false };
      });
      setLignes(initial);
    }
    setIsLoading(false);
  }

  useEffect(() => {
    chargerDonnees();
  }, []);

  function toggleCoche(id: string) {
    setLignes((prev) => ({ ...prev, [id]: { ...prev[id], coche: !prev[id].coche } }));
  }

  function majLigne(id: string, champ: "heures" | "type_heure", valeur: string | number) {
    setLignes((prev) => ({ ...prev, [id]: { ...prev[id], [champ]: valeur } }));
  }

  async function handleAjouterOuvrier(e: React.FormEvent) {
    e.preventDefault();
    if (!nouveauNom.trim()) return;
    setAjoutEnCours(true);
    const { error } = await supabase.from("profiles").insert({
      full_name: nouveauNom.trim(),
      qualification: nouvelleQualif.trim() || null,
      statut_emploi: nouveauStatut,
      role: "ouvrier",
      ...(nouveauStatut === "interimaire"
        ? {
            agence_interim: agenceInterim.trim() || null,
            type_contrat_interim: typeContratInterim,
            taux_horaire_brut: tauxHoraireBrut,
            coefficient_agence: coefficientAgence,
          }
        : {}),
    });
    if (!error) {
      setNouveauNom("");
      setNouvelleQualif("");
      setNouveauStatut("salarie");
      setAgenceInterim("");
      setFormOuvrierOuvert(false);
      await chargerDonnees();
    } else {
      alert("Erreur : " + error.message);
    }
    setAjoutEnCours(false);
  }

  async function handleEnregistrer() {
    if (!chantierId) {
      alert("Sélectionne un chantier.");
      return;
    }
    const selectionnes = Object.values(lignes).filter((l) => l.coche && l.heures > 0);
    if (selectionnes.length === 0) {
      alert("Coche au moins un ouvrier avec des heures.");
      return;
    }
    if (rapportArrete && selectionnes.some((l) => l.type_heure === "productive")) {
      setMessage(
        `⚠️ Arrêt intempéries validé (${rapportArrete.numero}) à cette date : la saisie d'heures productives est bloquée. Basculez les lignes concernées en « Intempérie ».`
      );
      return;
    }

    setIsSaving(true);
    setMessage(null);

    const inserts = selectionnes.map((l) => ({
      chantier_id: chantierId,
      user_id: l.ouvrier_id,
      date,
      heures:
        l.type_heure === "recuperation_intemperie"
          ? Math.min(1, Math.max(0, l.heures))
          : l.heures,
      taux_horaire_charge: tauxHoraire,
      type_heure: l.type_heure,
      panier_repas: indemnitesCalculees.panier,
      indemnite_transport: indemnitesCalculees.transport,
      indemnite_trajet: indemnitesCalculees.trajet,
    }));

    const { error } = await supabase.from("pointages").insert(inserts as TablesInsert<"pointages">[]);

    if (error) {
      setMessage("❌ Erreur : " + error.message);
    } else {
      const totalRecup = selectionnes
        .filter((l) => l.type_heure === "recuperation_intemperie")
        .reduce((acc, l) => acc + Math.min(1, Math.max(0, l.heures)), 0);
      if (totalRecup > 0) {
        await deduireHeuresARattraper(chantierId, totalRecup);
      }
      setMessage(`✓ ${selectionnes.length} pointage(s) enregistré(s) pour le ${new Date(date).toLocaleDateString("fr-FR")}.`);
      // Décoche tout après succès
      setLignes((prev) => {
        const reset: Record<string, LigneSaisie> = {};
        Object.keys(prev).forEach((k) => {
          reset[k] = { ...prev[k], coche: false };
        });
        return reset;
      });
    }
    setIsSaving(false);
  }

  return (
    <div className="min-h-screen bg-transparent p-4 lg:p-8 text-white">
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-2xl font-bold text-white">Feuille d'heures</h1>

        {/* Paramètres du jour */}
        <div className="rounded-xl border border-[#27272a] bg-[#18181b]/50 p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="chp-chantier" className="block text-sm text-gray-400 mb-1">Chantier</label>
            <select id="chp-chantier"
              value={chantierId}
              onChange={(e) => setChantierId(e.target.value)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-md p-2 focus:border-[#3f3f46] outline-none"
            >
              {chantiers.map((c) => (
                <option key={c.id} value={c.id}>
                  [{METIER_BADGE_CONFIG[normaliserMetierCode(c.metier)].label}] {c.nom}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="chp-date" className="block text-sm text-gray-400 mb-1">Date</label>
            <input id="chp-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-md p-2 focus:border-[#3f3f46] outline-none"
            />
          </div>
          <div>
            <label htmlFor="chp-taux-horaire-charge" className="block text-sm text-gray-400 mb-1">Taux horaire chargé (€)</label>
            <input id="chp-taux-horaire-charge"
              type="number"
              step="0.01"
              value={tauxHoraire}
              onChange={(e) => setTauxHoraire(parseFloat(e.target.value) || 0)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-md p-2 focus:border-[#3f3f46] outline-none"
            />
          </div>
          <div>
            <label htmlFor="chp-panier-fh" className="block text-xs text-gray-400 mb-1">Panier (€)</label>
            <input
              id="chp-panier-fh"
              type="number"
              step="0.5"
              min="0"
              disabled={Boolean(rapportArrete)}
              value={indemnitesCalculees.panier}
              onChange={(e) => setPanierBase(parseFloat(e.target.value) || 0)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-sm disabled:opacity-60 outline-none"
            />
          </div>
          <div>
            <label htmlFor="chp-transport-fh" className="block text-xs text-gray-400 mb-1">Transport (€)</label>
            <input
              id="chp-transport-fh"
              type="number"
              step="0.5"
              min="0"
              disabled={Boolean(rapportArrete)}
              value={indemnitesCalculees.transport}
              onChange={(e) => setTransportBase(parseFloat(e.target.value) || 0)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-sm disabled:opacity-60 outline-none"
            />
          </div>
          <div>
            <label htmlFor="chp-trajet-fh" className="block text-xs text-gray-400 mb-1">Trajet (€)</label>
            <input
              id="chp-trajet-fh"
              type="number"
              step="0.5"
              min="0"
              disabled={Boolean(rapportArrete)}
              value={indemnitesCalculees.trajet}
              onChange={(e) => setTrajetBase(parseFloat(e.target.value) || 0)}
              className="w-full bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-sm disabled:opacity-60 outline-none"
            />
          </div>
        </div>

        <AlerteIntemperiePointage
          rapport={rapportArrete}
          bloqueProductive={Object.values(lignes).some(
            (l) => l.coche && l.type_heure === "productive"
          )}
          onBasculerIntemperie={() =>
            setLignes((prev) => {
              const maj: Record<string, LigneSaisie> = {};
              for (const k of Object.keys(prev)) {
                maj[k] = {
                  ...prev[k],
                  type_heure:
                    prev[k].coche && prev[k].type_heure === "productive"
                      ? "intemperie"
                      : prev[k].type_heure,
                };
              }
              return maj;
            })
          }
          regleIndemnite={indemnitesCalculees.regle}
        />

        {/* Formulaire ajout ouvrier (dépliable) */}
        <div className="rounded-xl border border-[#27272a] bg-[#18181b]/50 overflow-hidden">
          <button
            onClick={() => setFormOuvrierOuvert(!formOuvrierOuvert)}
            className="w-full flex items-center justify-between p-4 text-sm font-semibold text-gray-400 hover:bg-[#18181b]/30 transition-colors"
          >
            <span className="flex items-center gap-2">
              <UserPlus className="h-4 w-4" />
              Ajouter un ouvrier
            </span>
            {formOuvrierOuvert ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {formOuvrierOuvert && (
            <form onSubmit={handleAjouterOuvrier} className="p-4 pt-0 space-y-3 border-t border-[#27272a]">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <input
                  type="text"
                  placeholder="Nom de l'ouvrier"
                  required
                  value={nouveauNom}
                  onChange={(e) => setNouveauNom(e.target.value)}
                  className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-sm focus:border-[#3f3f46] outline-none"
                />
                <input
                  type="text"
                  placeholder="Qualification (ex: bardeur confirmé)"
                  value={nouvelleQualif}
                  onChange={(e) => setNouvelleQualif(e.target.value)}
                  className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-sm focus:border-[#3f3f46] outline-none"
                />
                <select
                  value={nouveauStatut}
                  onChange={(e) =>
                    setNouveauStatut(e.target.value as "gerant_tns" | "salarie" | "interimaire")
                  }
                  className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-sm focus:border-[#3f3f46] outline-none"
                  aria-label="Statut"
                >
                  <option value="salarie">Salarié</option>
                  <option value="interimaire">Intérimaire</option>
                  <option value="gerant_tns">Gérant TNS</option>
                </select>
              </div>
              {nouveauStatut === "interimaire" && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-1">
                  <input
                    type="text"
                    placeholder="Agence intérim (ex: Manpower)"
                    value={agenceInterim}
                    onChange={(e) => setAgenceInterim(e.target.value)}
                    className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-xs outline-none"
                  />
                  <select
                    value={typeContratInterim}
                    onChange={(e) => {
                      const v = e.target.value as "delegation" | "gestion";
                      setTypeContratInterim(v);
                      setCoefficientAgence(v === "gestion" ? 1.75 : 2.05);
                    }}
                    className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-xs outline-none"
                  >
                    <option value="delegation">Délégation (coef ~2.05)</option>
                    <option value="gestion">Gestion (coef ~1.75)</option>
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="Taux brut (€)"
                    value={tauxHoraireBrut}
                    onChange={(e) => setTauxHoraireBrut(parseFloat(e.target.value) || 0)}
                    className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-xs outline-none"
                  />
                  <input
                    type="number"
                    step="0.01"
                    min="1"
                    placeholder="Coefficient"
                    value={coefficientAgence}
                    onChange={(e) => setCoefficientAgence(parseFloat(e.target.value) || 2)}
                    className="bg-[#27272a] border border-[#3f3f46] rounded-md p-2 text-xs outline-none"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={ajoutEnCours}
                className="rounded-md bg-red-600 hover:bg-red-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 transition-colors"
              >
                {ajoutEnCours ? "Ajout..." : "Ajouter"}
              </button>
            </form>
          )}
        </div>

        {/* Tableau des ouvriers */}
        <div className="rounded-xl border border-[#27272a] bg-[#18181b]/50 p-4">
          <h2 className="text-sm font-bold text-gray-300 uppercase tracking-wide mb-3">
            Équipe ({ouvriers.length})
          </h2>

          {isLoading ? (
            <p className="text-sm text-gray-500 text-center py-6">Chargement...</p>
          ) : ouvriers.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-6">Aucun ouvrier enregistré. Ajoute-en un ci-dessus.</p>
          ) : (
            <div className="space-y-2">
              {ouvriers.map((o) => {
                const ligne = lignes[o.id];
                if (!ligne) return null;
                return (
                  <div
                    key={o.id}
                    className={`flex flex-wrap items-center gap-3 rounded-lg border p-3 transition-colors ${
                      ligne.coche ? "border-[#27272a] bg-red-600/5" : "border-[#27272a] bg-transparent"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={ligne.coche}
                      onChange={() => toggleCoche(o.id)}
                      className="h-5 w-5 accent-cyan-500"
                      aria-label={`Cocher ${o.full_name}`}
                    />
                    <div className="flex-1 min-w-[120px]">
                      <p className="font-semibold text-gray-200 text-sm">{o.full_name}</p>
                      <p className="text-3xs text-gray-500">
                        {o.qualification || "—"}
                        {o.statut_emploi === "interimaire" && (
                          <span className="ml-1.5 rounded bg-red-600/20 text-gray-400 px-1.5 py-0.5 text-2xs font-bold uppercase">
                            Intérim
                          </span>
                        )}
                      </p>
                    </div>
                    <input
                      type="number"
                      step="0.5"
                      min="0"
                      max="24"
                      value={ligne.heures}
                      onChange={(e) => majLigne(o.id, "heures", parseFloat(e.target.value) || 0)}
                      disabled={!ligne.coche}
                      className="w-20 bg-[#27272a] border border-[#3f3f46] rounded-md p-1.5 text-sm text-center focus:border-[#3f3f46] outline-none disabled:opacity-40"
                      aria-label="Heures"
                    />
                    <span className="text-xs text-gray-500">h</span>
                    <select
                      value={ligne.type_heure}
                      onChange={(e) => majLigne(o.id, "type_heure", e.target.value)}
                      disabled={!ligne.coche}
                      className="bg-[#27272a] border border-[#3f3f46] rounded-md p-1.5 text-xs focus:border-[#3f3f46] outline-none disabled:opacity-40"
                      aria-label="Type d'heure"
                    >
                      <option value="productive">Productive</option>
                      <option value="intemperie">Intempérie</option>
                      <option value="recuperation_intemperie">Récup. intemp. (max 1h/j)</option>
                      <option value="supplementaire">Supplémentaire</option>
                    </select>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {message && (
          <div className={`rounded-lg border p-3 text-sm ${message.startsWith("✓") ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-400" : "border-rose-500/40 bg-rose-500/10 text-rose-400"}`}>
            {message}
          </div>
        )}

        <button
          onClick={handleEnregistrer}
          disabled={isSaving}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-red-600 hover:bg-red-600 py-3 font-bold text-white disabled:opacity-50 transition-colors"
        >
          <Save className="h-5 w-5" />
          {isSaving ? "Enregistrement..." : "Enregistrer la feuille d'heures"}
        </button>
      </div>
    </div>
  );
}
