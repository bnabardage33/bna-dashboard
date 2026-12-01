// app/terrain/chantier/page.tsx
"use client";

import { useEffect, useState, useMemo } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { resoudreContexteEntreprise } from "@/lib/contexteEntreprise";
import {
  OPTIONS_TVA_BTP,
  calculerDistanceVolOiseauKm,
  determinerZoneFFB,
} from "@/lib/baremeFFBGironde";
import {
  Layers3,
  Plus,
  MapPin,
  Calendar,
  Building,
  User,
  Trash2,
  Pencil,
  X,
  ArrowRight,
  List,
  Search,
  Copy,
  Check,
  BarChartHorizontal,
} from "lucide-react";
import PlanningChantiers from "@/components/PlanningChantiers";
import ConfirmationSuppressionModal from "@/components/terrasse/ConfirmationSuppressionModal";
import CorbeilleBardageModal from "@/components/bardage/CorbeilleBardageModal";
import ModifierChantierBardageModal from "@/components/bardage/ModifierChantierBardageModal";
import {
  mettreChantierBardageEnCorbeille,
  recupererChantiersCorbeilleBardage,
} from "@/lib/bardage/corbeilleService";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function estUuid(value: string | null): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

type Client = { id: string; nom: string; societe: string | null };

type Chantier = {
  id: string;
  nom: string | null;
  client_id: string;
  adresse_chantier: string | null;
  date_debut: string | null;
  date_fin: string | null;
  statut: string;
  materiau_structurel?: string | null;
  moyen_acces?: string | null;
  zone_vent?: number | null;
  contact_chantier?: string | null;
  notes_terrain?: string | null;
  clients: { nom: string; societe: string | null } | null;
  code_acces: string | null;
  chantier_zones?: { id: string; nom: string }[];
  metier?: string | null;
  entreprise_id?: string | null;
};

export default function ChantiersPage() {
  const [chantiers, setChantiers] = useState<Chantier[]>([]);
  const [viewMode, setViewMode] = useState<"liste" | "gantt">("liste");
  const [filtreStatut, setFiltreStatut] = useState<string>("tous");

  const handleUpdateDates = async (id: string, newDebut: string, newFin: string) => {
    setChantiers((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, date_debut: newDebut, date_fin: newFin } : c
      )
    );
    await supabase
      .from("chantiers")
      .update({ date_debut: newDebut, date_fin: newFin })
      .eq("id", id);
  };

  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [erreurChargement, setErreurChargement] = useState<string | null>(null);
  const [modalOuvert, setModalOuvert] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [recherche, setRecherche] = useState("");

  // Gestion de la Corbeille
  const [corbeilleOuverte, setCorbeilleOuverte] = useState(false);
  const [nbCorbeille, setNbCorbeille] = useState(0);
  const [chantierAMettreEnCorbeille, setChantierAMettreEnCorbeille] =
    useState<Chantier | null>(null);
  const [miseEnCorbeilleEnCours, setMiseEnCorbeilleEnCours] = useState(false);

  // Modification d'un chantier existant
  const [chantierAModifier, setChantierAModifier] = useState<Chantier | null>(null);

  // Formulaire nouveau chantier
  const [nom, setNom] = useState("");
  const [clientId, setClientId] = useState("");
  const [adresse, setAdresse] = useState("");
  const [dateDebut, setDateDebut] = useState("");
  const [dateFin, setDateFin] = useState("");
  const [materiauStructurel, setMateriauStructurel] = useState("Bois / Mélèze");
  const [tauxTva, setTauxTva] = useState<number>(20);
  const [creationEnCours, setCreationEnCours] = useState(false);

  async function fetchClients() {
    const { data, error } = await supabase
      .from("clients")
      .select("id, nom, societe")
      .order("nom");
    if (error) {
      console.error("[chantier] Erreur chargement clients :", error);
      setErreurChargement((prev) =>
        prev ? `${prev} | Clients : ${error.code ?? ""} ${error.message}`.trim() : `Clients : ${error.code ?? ""} ${error.message}`.trim()
      );
      return;
    }
    if (data) setClients(data as Client[]);
  }

  async function fetchChantiers() {
    setLoading(true);
    setErreurChargement(null);
    try {
      // Filtrage strict Bardage : on accepte les chantiers bardage explicites et les historiques NULL,
      // tout en excluant les chantiers en corbeille et ceux disposant d'une fiche terrasse.
      const { data, error } = await (supabase
        .from("chantiers") as any)
        .select("*, clients(nom, societe), chantier_zones(id, nom), chantier_terrasses(id)")
        .or("metier.eq.bardage,metier.is.null")
        .neq("statut", "corbeille")
        .order("created_at", { ascending: false });

      if (error) {
        console.error("Erreur chargement chantiers bardage:", error);
        const fallback = await (supabase
          .from("chantiers") as any)
          .select("*, clients(nom, societe)")
          .or("metier.eq.bardage,metier.is.null")
          .neq("statut", "corbeille")
          .order("created_at", { ascending: false });
        if (fallback.error) {
          console.error("Erreur fallback chantiers bardage:", fallback.error);
          setErreurChargement(`${fallback.error.code ?? ""} ${fallback.error.message}`.trim());
        } else if (fallback.data) {
          const filtres = (fallback.data as (Chantier & { metier?: string })[]).filter(
            (c) => c.metier !== "terrasse"
          );
          setChantiers(filtres);
        }
      } else if (data) {
        const filtres = (data as (Chantier & {
          metier?: string;
          chantier_terrasses?: { id: string }[];
        })[]).filter((c) => {
          if (c.metier === "terrasse") return false;
          if (Array.isArray(c.chantier_terrasses) && c.chantier_terrasses.length > 0) return false;
          return true;
        });
        setChantiers(filtres);
      }

      // Compter les chantiers bardage en corbeille
      const corbeilleListe = await recupererChantiersCorbeilleBardage(supabase);
      setNbCorbeille(corbeilleListe.length);
    } catch (e) {
      console.error("Exception chargement chantiers bardage:", e);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchClients();
    fetchChantiers();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId) return;
    setCreationEnCours(true);

    const { entreprise_id } = await resoudreContexteEntreprise(null);

    if (!estUuid(entreprise_id)) {
      console.error(
        "Chantiers : création refusée — contexte entreprise introuvable ou invalide dans la session."
      );
      setCreationEnCours(false);
      alert(
        "Impossible de créer le chantier : votre session ne contient pas d'entreprise identifiée. Reconnectez-vous et réessayez."
      );
      return;
    }

    let zoneDeplacement: string | null = null;
    let distanceVolOiseauKm: number | null = null;

    if (adresse.trim()) {
      try {
        const [{ data: entData }, geoRes] = await Promise.all([
          supabase
            .from("entreprises")
            .select("depot_lat, depot_lng")
            .eq("id", entreprise_id)
            .maybeSingle(),
          fetch("/api/geocoder", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ adresse: adresse.trim() }),
          }),
        ]);
        if (
          entData?.depot_lat &&
          entData?.depot_lng &&
          geoRes.ok
        ) {
          const geo = (await geoRes.json()) as { lat?: number; lng?: number };
          if (typeof geo.lat === "number" && typeof geo.lng === "number") {
            distanceVolOiseauKm = calculerDistanceVolOiseauKm(
              entData.depot_lat,
              entData.depot_lng,
              geo.lat,
              geo.lng
            );
            zoneDeplacement = determinerZoneFFB(distanceVolOiseauKm);
          }
        }
      } catch {
        // Calcul FFB optionnel lors de la création
      }
    }

    const { error } = await supabase.from("chantiers").insert({
      nom: nom || null,
      client_id: clientId,
      adresse_chantier: adresse || null,
      date_debut: dateDebut || null,
      date_fin: dateFin || null,
      materiau_structurel: materiauStructurel || undefined,
      taux_tva: tauxTva,
      zone_deplacement: zoneDeplacement,
      distance_vol_oiseau_km: distanceVolOiseauKm,
      statut: "prevu",
      code_acces:
        "BNA-" + Math.random().toString(36).substring(2, 8).toUpperCase(),
      checklist: { tasseaux: false, pare_pluie: false, pose: false, finition: false },
      metier: "bardage",
      entreprise_id,
    } as any);

    setCreationEnCours(false);

    if (error) {
      alert("Erreur : " + error.message);
      return;
    }

    setNom("");
    setClientId("");
    setAdresse("");
    setDateDebut("");
    setDateFin("");
    setModalOuvert(false);
    fetchChantiers();
  }

  async function handleConfirmerMiseEnCorbeille() {
    if (!chantierAMettreEnCorbeille) return;
    setMiseEnCorbeilleEnCours(true);
    try {
      await mettreChantierBardageEnCorbeille(
        supabase,
        chantierAMettreEnCorbeille.id
      );
      // Retirer immédiatement de la liste active
      setChantiers((prev) =>
        prev.filter((c) => c.id !== chantierAMettreEnCorbeille.id)
      );
      setNbCorbeille((prev) => prev + 1);
      setChantierAMettreEnCorbeille(null);
    } catch (err) {
      alert(
        err instanceof Error
          ? err.message
          : "Erreur lors de la mise à la corbeille."
      );
    } finally {
      setMiseEnCorbeilleEnCours(false);
    }
  }

  // Filtrage combiné : recherche + statut
  const chantiersFiltres = useMemo(() => {
    return chantiers.filter((ch) => {
      // Filtre statut
      if (filtreStatut !== "tous" && ch.statut !== filtreStatut) {
        return false;
      }
      // Filtre recherche
      if (recherche.trim()) {
        const q = recherche.toLowerCase();
        return (
          ch.nom?.toLowerCase().includes(q) ||
          ch.clients?.nom?.toLowerCase().includes(q) ||
          ch.clients?.societe?.toLowerCase().includes(q) ||
          ch.adresse_chantier?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [chantiers, filtreStatut, recherche]);

  return (
    <div className="-mt-4 -mb-12 -mx-4 sm:mx-0 min-h-screen bg-[#09090b] text-[#F5EFEA] selection:bg-[#D97732]/20 selection:text-[#D96B27] px-4 py-6 sm:py-8 transition-colors">
      <div className="mx-auto w-full max-w-5xl space-y-6">
        {/* 1. Bannière d'en-tête (Identité BNA Espace Métier Bardage) */}
        <section className="rounded-2xl sm:rounded-3xl border border-[#27272a] bg-[#18181b] p-5 sm:p-6 md:p-8 shadow-[0_10px_30px_rgba(0,0,0,0.04)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-[#D96B27]/20 bg-[#D96B27]/10 text-[#D96B27]">
                  <Layers3 className="h-5 w-5" strokeWidth={2} />
                </span>
                <p className="text-xs font-bold uppercase tracking-[2.5px] text-[#D96B27]">
                  BNA Pilotage BTP · Espace Métier
                </p>
              </div>
              <h1 className="mt-2 text-xl sm:text-2xl md:text-3xl font-bold tracking-tight text-[#F5EFEA]">
                Chantiers Bardage
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-[#a1a1aa] max-w-2xl leading-relaxed">
                Espace dédié aux projets de bardage : calepinage 2D/3D DTU 41.2 / DTU 45.4, suivi des 4 phases de pose et pilotage d&apos;exécution.
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCorbeilleOuverte(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-[#3f3f46] bg-[#27272a] hover:bg-[#27272a] px-4 py-3 text-sm font-bold text-[#F5EFEA] hover:text-[#D96B27] hover:border-[#D96B27]/40 transition-all shadow-xs"
                title="Accéder à la corbeille des chantiers bardage"
              >
                <Trash2 className="h-4 w-4 text-[#D96B27]" />
                <span>Corbeille</span>
                {nbCorbeille > 0 && (
                  <span className="rounded-full bg-[#D96B27] px-2 py-0.5 text-xs font-bold text-white">
                    {nbCorbeille}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setModalOuvert(true)}
                aria-label="Ajouter un chantier"
                className="inline-flex items-center gap-2 rounded-xl bg-[#D96B27] px-5 py-3 text-sm font-bold text-white shadow-sm transition-all hover:bg-[#E07A38] active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]"
              >
                <Plus className="h-5 w-5" />
                <span>Nouveau Chantier Bardage</span>
              </button>
            </div>
          </div>

          {erreurChargement && (
            <div className="mt-4 rounded-xl border border-red-500/40 bg-red-950/30 px-4 py-3 text-sm text-red-200">
              <p className="font-semibold text-red-300">Erreur de chargement</p>
              <p className="mt-1 font-mono text-xs text-red-100">{erreurChargement}</p>
            </div>
          )}

          {/* Barre de recherche, bascule vue et filtres de statut */}
          <div className="mt-6 flex flex-col gap-3 pt-5 border-t border-[#27272a] sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <input
                type="text"
                value={recherche}
                onChange={(e) => setRecherche(e.target.value)}
                placeholder="Rechercher par nom de chantier, client, adresse..."
                className="w-full rounded-xl border border-[#3f3f46] bg-[#27272a] pl-10 pr-4 py-2.5 text-sm text-[#F5EFEA] placeholder:text-[#a1a1aa] focus:border-[#D96B27] focus:bg-[#18181b] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20 transition-all"
              />
              <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-[#a1a1aa]" />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Bascule Vue Liste / Gantt */}
              <div className="flex items-center gap-1 rounded-xl border border-[#3f3f46] bg-[#27272a] p-1">
                <button
                  type="button"
                  onClick={() => setViewMode("liste")}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                    viewMode === "liste"
                      ? "bg-[#18181b] text-[#F5EFEA] shadow-sm"
                      : "text-[#a1a1aa] hover:text-[#F5EFEA]"
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>Liste</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("gantt")}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                    viewMode === "gantt"
                      ? "bg-[#18181b] text-[#F5EFEA] shadow-sm"
                      : "text-[#a1a1aa] hover:text-[#F5EFEA]"
                  }`}
                >
                  <BarChartHorizontal className="h-3.5 w-3.5" />
                  <span>Planning</span>
                </button>
              </div>

              {/* Filtres de statut */}
              <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#3f3f46] bg-[#27272a] p-1">
                {[
                  { id: "tous", label: "Tous" },
                  { id: "prevu", label: "Prévus" },
                  { id: "en_cours", label: "En cours" },
                  { id: "termine", label: "Terminés" },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFiltreStatut(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                      filtreStatut === f.id
                        ? "bg-[#18181b] text-[#F5EFEA] shadow-sm"
                        : "text-[#a1a1aa] hover:text-[#F5EFEA]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* 2. Grille des Chantiers Bardage */}
        {loading ? (
          <div className="flex min-h-72 items-center justify-center rounded-2xl sm:rounded-3xl border border-[#27272a] bg-[#18181b] p-8 shadow-[0_10px_30px_rgba(0,0,0,0.04)]">
            <div className="flex flex-col items-center gap-3">
              <div className="h-10 w-10 animate-spin rounded-full border-3 border-[#D97732] border-t-transparent" />
              <p className="text-sm font-medium text-[#a1a1aa]">
                Chargement des chantiers bardage...
              </p>
            </div>
          </div>
        ) : chantiersFiltres.length === 0 ? (
          <section className="rounded-2xl sm:rounded-3xl border border-dashed border-[#DCDCDC] bg-[#18181b] p-10 sm:p-12 text-center shadow-xs">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#D96B27]/10 border border-[#D96B27]/20 text-[#D96B27]">
              <Layers3 className="h-7 w-7" />
            </div>
            <h3 className="mt-4 text-lg font-bold text-[#F5EFEA]">
              {chantiers.length === 0
                ? "Aucun chantier bardage pour le moment"
                : "Aucun résultat pour cette recherche"}
            </h3>
            <p className="mt-1 text-xs text-[#a1a1aa] max-w-md mx-auto">
              {chantiers.length === 0
                ? "Créez votre premier projet de bardage pour accéder au calepinage 2D/3D et au suivi complet des travaux."
                : "Modifiez vos filtres ou lancez une autre recherche."}
            </p>
            {chantiers.length === 0 && (
              <button
                type="button"
                onClick={() => setModalOuvert(true)}
                className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#D96B27] hover:bg-[#E07A38] active:scale-[0.98] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-all"
              >
                <Plus className="h-4 w-4" />
                Créer mon premier chantier bardage
              </button>
            )}
          </section>
        ) : viewMode === "gantt" ? (
          <PlanningChantiers
            chantiers={chantiersFiltres.map((c) => ({
              id: c.id,
              nom: c.nom,
              client_nom: c.clients?.nom || null,
              client_societe: c.clients?.societe || null,
              adresse_chantier: c.adresse_chantier,
              date_debut: c.date_debut,
              date_fin: c.date_fin,
              statut: c.statut,
              metier: "bardage",
            }))}
            onUpdateDates={handleUpdateDates}
          />
        ) : (
          <div className="grid grid-cols-1 min-[480px]:grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {chantiersFiltres.map((ch) => {
              const nomClient =
                ch.clients?.societe || ch.clients?.nom || "Client direct";
              const nbZones = Array.isArray(ch.chantier_zones)
                ? ch.chantier_zones.length
                : 0;

              return (
                <div
                  key={ch.id}
                  className="group relative flex flex-col justify-between rounded-2xl sm:rounded-3xl border border-[#27272a] bg-[#18181b] p-5 sm:p-6 shadow-[0_10px_30px_rgba(0,0,0,0.03)] transition-all duration-200 hover:-translate-y-1 hover:border-[#D96B27]/60 hover:shadow-[0_15px_35px_rgba(184,91,43,0.08)]"
                >
                  <div>
                    {/* Statut & badge métier */}
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className="rounded-md border border-[#D96B27]/20 bg-[#D96B27]/10 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#D96B27]">
                        Bardage DTU 41.2 / 45.4
                      </span>

                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          ch.statut === "termine"
                            ? "bg-emerald-500/15 text-emerald-300 border border-emerald-200"
                            : ch.statut === "en_cours"
                            ? "bg-amber-500/15 text-amber-900 border border-amber-200"
                            : "bg-[#27272a] text-[#a1a1aa] border border-[#3f3f46]"
                        }`}
                      >
                        {ch.statut === "termine"
                          ? "Terminé"
                          : ch.statut === "en_cours"
                          ? "En cours"
                          : "Prévu"}
                      </span>
                    </div>

                    {/* Titre & Client */}
                    <h3 className="text-lg font-bold text-[#F5EFEA] tracking-tight group-hover:text-[#D96B27] transition-colors truncate">
                      {ch.nom || nomClient}
                    </h3>

                    <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#a1a1aa] truncate">
                      <User className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <span className="truncate">{nomClient}</span>
                    </p>

                    {/* Adresse */}
                    {ch.adresse_chantier && (
                      <p className="mt-2 flex items-center gap-1.5 text-xs text-[#a1a1aa] truncate">
                        <MapPin className="h-3.5 w-3.5 text-[#D96B27] shrink-0" />
                        <span className="truncate">{ch.adresse_chantier}</span>
                      </p>
                    )}

                    {/* Planning / Démarrage — Zone dédiée claire */}
                    <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-[#a1a1aa]">
                      <Calendar className="h-3.5 w-3.5 text-gray-400 shrink-0" />
                      <span>
                        {ch.date_debut
                          ? `Démarrage : ${new Date(ch.date_debut).toLocaleDateString("fr-FR")}`
                          : "Non démarré"}
                      </span>
                    </div>
                  </div>

                  {/* Zone d'actions inférieure : Grille équilibrée 2x2 + Bouton Hub maîtrisé */}
                  <div className="mt-4 pt-3.5 border-t border-[#27272a] flex flex-col gap-2">
                    {/* Grille équilibrée de deux colonnes pour les 4 actions secondaires */}
                    <div className="grid grid-cols-2 gap-2">
                      {/* 1. Bouton Modifier — Accent cuivre BNA */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setChantierAModifier(ch);
                        }}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#3f3f46] bg-[#27272a] hover:bg-[#27272a] hover:border-[#D96B27]/40 px-2.5 text-xs font-semibold text-[#F5EFEA] hover:text-[#D96B27] active:scale-[0.98] transition-all shadow-2xs group"
                        title="Modifier les informations du chantier"
                        aria-label={`Modifier ${ch.nom || "le chantier"}`}
                      >
                        <Pencil className="h-3.5 w-3.5 text-gray-400 group-hover:text-[#D96B27] shrink-0 transition-colors" />
                        <span className="truncate">Modifier</span>
                      </button>

                      {/* 2. Lien GPS Itinéraire réel (Google Maps Directions) — Style neutre */}
                      {ch.adresse_chantier ? (
                        <a
                          href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ch.adresse_chantier)}&travelmode=driving`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#3f3f46] bg-[#27272a] hover:bg-[#27272a] hover:border-[#D96B27]/40 px-2.5 text-xs font-semibold text-[#a1a1aa] hover:text-[#F5EFEA] active:scale-[0.98] transition-all shadow-2xs truncate"
                          title="Lancer l'itinéraire GPS Google Maps vers le chantier"
                        >
                          <span className="truncate">🗺️ GPS Itinéraire</span>
                        </a>
                      ) : (
                        <div
                          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#3f3f46]/60 bg-[#27272a]/60 px-2.5 text-xs font-semibold text-[#AAAAAA] cursor-not-allowed select-none"
                          title="Adresse non renseignée — navigation indisponible"
                        >
                          <span className="truncate">🗺️ GPS Itinéraire</span>
                        </div>
                      )}

                      {/* 3. Bouton Lien client — Style neutre */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!ch.code_acces) return;
                          const link = `${window.location.origin}/espace-client/${ch.code_acces}`;
                          navigator.clipboard.writeText(link);
                          setCopiedId(ch.id);
                          setTimeout(() => setCopiedId(null), 2000);
                        }}
                        disabled={!ch.code_acces}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-[#3f3f46] bg-[#27272a] hover:bg-[#27272a] hover:border-[#D96B27]/40 px-2.5 text-xs font-semibold text-[#a1a1aa] hover:text-[#F5EFEA] active:scale-[0.98] transition-all shadow-2xs disabled:opacity-40 disabled:cursor-not-allowed"
                        title={ch.code_acces ? "Copier le lien d'accès espace client" : "Code d'accès non généré"}
                      >
                        {copiedId === ch.id ? (
                          <Check size={13} className="text-emerald-600 shrink-0" />
                        ) : (
                          <Copy size={13} className="text-gray-400 shrink-0" />
                        )}
                        <span className="truncate">{copiedId === ch.id ? "Copié !" : "Lien client"}</span>
                      </button>

                      {/* 4. Bouton Corbeille — Traitement rouge doux */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setChantierAMettreEnCorbeille(ch);
                        }}
                        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200/80 bg-red-500/15 text-red-600 hover:bg-red-100 hover:border-red-300 hover:text-red-300 active:scale-[0.98] transition-all shadow-2xs"
                        title="Mettre ce chantier à la corbeille"
                        aria-label={`Mettre à la corbeille ${ch.nom || "le chantier"}`}
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Corbeille</span>
                      </button>
                    </div>

                    {/* Action principale au poids visuel maîtrisé */}
                    <Link
                      href={`/terrain/chantier/${ch.id}`}
                      className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl bg-[#23272B] px-3 text-xs font-bold text-white transition-all hover:bg-[#D96B27] active:scale-[0.98] shadow-2xs"
                    >
                      <span>Ouvrir Hub Bardage</span>
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Modal pour Nouveau Chantier Bardage — Design Harmonisé BNA Clair */}
        {modalOuvert && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-[1000] flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-200"
            onClick={() => setModalOuvert(false)}
          >
            <div
              className="relative w-full max-w-xl overflow-hidden rounded-2xl sm:rounded-3xl border border-[#27272a] bg-[#18181b] text-[#F5EFEA] shadow-[0_25px_60px_rgba(0,0,0,0.15)] animate-in zoom-in-95 duration-150"
              onClick={(e) => e.stopPropagation()}
            >
              {/* En-tête cuivré et élégant */}
              <div className="border-b border-[#3f3f46] bg-[#27272a] px-6 py-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#D96B27]/20 bg-[#D96B27]/10 text-[#D96B27]">
                      <Layers3 className="h-5 w-5" strokeWidth={2} />
                    </span>
                    <div>
                      <p className="text-xs font-bold uppercase tracking-[2.5px] text-[#D96B27]">
                        Nouveau Projet
                      </p>
                      <h2 className="text-xl font-bold tracking-tight text-[#F5EFEA]">
                        Créer un Chantier Bardage
                      </h2>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setModalOuvert(false)}
                    className="flex h-9 w-9 items-center justify-center rounded-xl text-gray-400 transition-colors hover:bg-[#27272a] hover:text-[#F5EFEA]"
                    aria-label="Fermer"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
              </div>

              {/* Formulaire complet */}
              <form onSubmit={handleSubmit} className="space-y-4 p-6">
                <div>
                  <label
                    htmlFor="chp-nom-du-chantier"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                  >
                    Nom du chantier <span className="text-[#D96B27]">*</span>
                  </label>
                  <input
                    id="chp-nom-du-chantier"
                    value={nom}
                    onChange={(e) => setNom(e.target.value)}
                    placeholder="Ex. Bardage Clin Bois — Villa Arcachon"
                    required
                    className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] placeholder:text-gray-400 focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="chp-client-associe"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                  >
                    Client associé <span className="text-[#D96B27]">*</span>
                  </label>
                  <select
                    id="chp-client-associe"
                    value={clientId}
                    onChange={(e) => setClientId(e.target.value)}
                    required
                    className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                  >
                    <option value="">— Sélectionner un client —</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.societe ? `${c.societe} (${c.nom})` : c.nom}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="chp-adresse-du-site-des-travaux"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                  >
                    Adresse du site des travaux
                  </label>
                  <input
                    id="chp-adresse-du-site-des-travaux"
                    value={adresse}
                    onChange={(e) => setAdresse(e.target.value)}
                    placeholder="Ex. 14 Route des Plages, 33120 Arcachon"
                    className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] placeholder:text-gray-400 focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="chp-materiau-predominant"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                  >
                    Matériau prédominant
                  </label>
                  <select
                    id="chp-materiau-predominant"
                    value={materiauStructurel}
                    onChange={(e) => setMateriauStructurel(e.target.value)}
                    className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                  >
                    <option value="Bois / Mélèze">Bois Naturel / Mélèze</option>
                    <option value="Panneaux HPL Trespa">Panneaux HPL (Trespa / Fundermax)</option>
                    <option value="Composite Fibres-Ciment">Composite / Fibres-Ciment (Cedral)</option>
                    <option value="Cassettes Métalliques Alu">Cassettes Métalliques / Zinc / Alu</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor="chp-date-debut-prevue"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                    >
                      Date début prévue
                    </label>
                    <input
                      id="chp-date-debut-prevue"
                      type="date"
                      value={dateDebut}
                      onChange={(e) => setDateDebut(e.target.value)}
                      className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="chp-date-fin-estimee"
                      className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                    >
                      Date fin estimée
                    </label>
                    <input
                      id="chp-date-fin-estimee"
                      type="date"
                      value={dateFin}
                      onChange={(e) => setDateFin(e.target.value)}
                      className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="chp-taux-tva"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#a1a1aa]"
                  >
                    Taux de TVA BTP
                  </label>
                  <select
                    id="chp-taux-tva"
                    value={tauxTva}
                    onChange={(e) => setTauxTva(parseFloat(e.target.value))}
                    className="w-full rounded-xl border border-[#27272a] bg-[#18181b] px-4 py-2.5 text-sm font-medium text-[#F5EFEA] focus:border-[#D96B27] focus:outline-none focus:ring-2 focus:ring-[#B85B2B]/20"
                  >
                    {OPTIONS_TVA_BTP.map((opt) => (
                      <option key={opt.taux} value={opt.taux}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-[11px] text-[#a1a1aa]">
                    {OPTIONS_TVA_BTP.find((o) => o.taux === tauxTva)?.aide}
                  </p>
                </div>

                {/* Boutons d'action du formulaire */}
                <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#27272a]">
                  <button
                    type="button"
                    onClick={() => setModalOuvert(false)}
                    className="rounded-xl border border-[#3f3f46] bg-[#18181b] px-4 py-2.5 text-xs font-bold text-[#F5EFEA] hover:bg-[#27272a] transition-colors"
                  >
                    Annuler
                  </button>

                  <button
                    type="submit"
                    disabled={creationEnCours}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#D96B27] px-5 py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:bg-[#E07A38] active:scale-[0.98] disabled:opacity-50"
                  >
                    {creationEnCours ? "Création en cours..." : "Enregistrer le Chantier"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal Corbeille Bardage */}
        <CorbeilleBardageModal
          ouvert={corbeilleOuverte}
          onFermer={() => setCorbeilleOuverte(false)}
          onActualiser={fetchChantiers}
        />

        {/* Modal Confirmation mise en corbeille */}
        {chantierAMettreEnCorbeille && (
          <ConfirmationSuppressionModal
            ouvert={Boolean(chantierAMettreEnCorbeille)}
            titre="Mettre ce chantier à la corbeille ?"
            message="Le chantier ne sera plus visible dans la liste active. Vous pourrez le restaurer à tout moment depuis la corbeille."
            nomChantier={chantierAMettreEnCorbeille.nom || "Chantier bardage"}
            estDefinitif={false}
            enCours={miseEnCorbeilleEnCours}
            onConfirmer={handleConfirmerMiseEnCorbeille}
            onAnnuler={() => setChantierAMettreEnCorbeille(null)}
          />
        )}

        {/* Modal Modifier Chantier Bardage */}
        {chantierAModifier && (
          <ModifierChantierBardageModal
            chantier={chantierAModifier}
            clients={clients}
            ouvert={Boolean(chantierAModifier)}
            onFermer={() => setChantierAModifier(null)}
            onSucces={(modifie) => {
              setChantiers((prev) =>
                prev.map((c) => (c.id === modifie.id ? { ...c, ...modifie } : c))
              );
              setChantierAModifier(null);
            }}
          />
        )}
      </div>
    </div>
  );
}
