// components/catalogue/ProductFormModal.tsx
//
// Modal de création/édition COMMUN aux deux catalogues. Le rendu des champs
// « Dimensions » et « Tarifs » est piloté par `type` ; toute la conversion vers
// la base passe par `mappers.ts`.

"use client";

import { useEffect, useState } from "react";
import { Plus, Save, Trash2, X } from "lucide-react";
import { fmtEuro } from "@/lib/financeCalculs";
import {
  ENUMS_CAT_ACCESSOIRE,
  ENUMS_TYPE_MATERIAL,
  LIBELLES_ACCESSOIRE,
  LIBELLES_TYPE_MATERIAL,
  UNITES_VENTE,
  emptyForType,
  type CatalogueType,
  type CatAccessoireTerrasse,
  type DimensionItem,
  type NatureCout,
  type ProductDraft,
  type ProductDraftPatch,
  type TypeMaterialTerrasse,
} from "./types";
import { useScraping } from "@/hooks/useScrapingCatalogue";
import { supabase } from "@/lib/supabase";
import {
  CADENCES_DEFAUT,
  calculerTarifMainOeuvre,
  fusionnerCadencesDepuisCatalogueTemps,
  getPresetsCadenceMainOeuvre,
  type CadencesTempsPose,
} from "@/lib/tempsPoseCalcul";
import {
  calculerIndicateurMargeTarif,
  calculerPrixVenteDepuisRevient,
  estContexteOssature,
  GAMME_MATERIAU_CONFIG,
  GAMMES_MATERIAU_ORDRE,
  getGammeLibellesContextuels,
  normaliserGammeMateriau,
  parseNombreDecimal,
  type GammeMateriau,
} from "@/types/catalogue";

export interface ProductImportCandidates {
  prix?: string;
  fabricant?: string;
  reference?: string;
  unite?: string;
  fournisseur?: string;
}

export interface ProductFormModalProps {
  open: boolean;
  type: CatalogueType;
  initial?: ProductDraft | null;
  /** Terrasse accessoire uniquement : catégorie pré-sélectionnée à la création. */
  initialCategorie?: CatAccessoireTerrasse | null;
  /** Bardage uniquement : type de coût pré-sélectionné à la création. */
  typeCoutDefaut?: NatureCout;
  /** Terrasse accessoire uniquement : type de coût pré-sélectionné à la création. */
  initialTypeCout?: NatureCout;
  importInitialUrl?: string;
  importCandidates?: ProductImportCandidates | null;
  importContextKey: number;
  onClose: () => void;
  onSave: (values: ProductDraft) => void | Promise<void>;
}

type Onglet = "general" | "dimensions" | "tarifs";

const labelCls = "block text-xs font-semibold text-gray-400 mb-1";
const inputCls =
  "w-full rounded border border-[#3f3f46] bg-[#27272a] p-2 text-sm text-slate-100 focus:border-[#D96B27] focus:outline-none";
const blocCls = "rounded-lg border border-[#3f3f46] bg-[#111827] p-3 space-y-3";

/** Fusion d'un patch scrapé dans l'état courant (conserve les champs vides). */
function appliquerPatch(prev: ProductDraft, patch: ProductDraftPatch): ProductDraft {
  if (prev.kind !== patch.kind) return prev;

  const definis = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => {
      if (v === undefined || v === null) return false;
      if (typeof v === "string" && v.trim() === "") return false;
      if (Array.isArray(v) && v.length === 0) return false;
      return true;
    })
  );

  let suivant = { ...prev, ...definis } as ProductDraft;

  // Bardage : fusionner la dimension scrapée dans la première ligne existante
  // (comportement historique : on remplace la 1ʳᵉ, on ne perd pas les autres).
  if (
    prev.kind === "BARDAGE" &&
    patch.kind === "BARDAGE" &&
    patch.dimensions_disponibles &&
    patch.dimensions_disponibles.length > 0
  ) {
    const inc = patch.dimensions_disponibles[0];
    const base = prev.dimensions_disponibles;
    const fusion: DimensionItem =
      base.length > 0
        ? {
            longueur_mm: inc.longueur_mm ?? base[0].longueur_mm,
            largeur_mm: inc.largeur_mm ?? base[0].largeur_mm,
            epaisseur_mm: inc.epaisseur_mm ?? base[0].epaisseur_mm,
          }
        : { longueur_mm: inc.longueur_mm, largeur_mm: inc.largeur_mm, epaisseur_mm: inc.epaisseur_mm };
    suivant = {
      ...(suivant as Extract<ProductDraft, { kind: "BARDAGE" }>),
      dimensions_disponibles: base.length > 0 ? [fusion, ...base.slice(1)] : [fusion],
    };
  }

  return suivant;
}

/** État de départ : édition fournie, sinon brouillon vide (Bardage : `typeCoutDefaut`). */
function valeurInitiale(
  type: CatalogueType,
  initial: ProductDraft | null,
  typeCoutDefaut?: NatureCout,
  initialCategorie?: CatAccessoireTerrasse | null,
  initialTypeCout?: NatureCout
): ProductDraft {
  if (initial) return initial;
  const vide = emptyForType(type);
  if (vide.kind === "BARDAGE" && typeCoutDefaut) {
    return { ...vide, type_cout: typeCoutDefaut };
  }
  // Création d'un accessoire : on injecte la catégorie et le type de coût
  // pré-sélectionnés (onglet métier actif côté catalogue Terrasse), sans
  // casser l'union. Onglet « Prestations » ⇒ `type_cout: "main_oeuvre"`.
  if (vide.kind === "TERRASSE_ACCESSOIRE") {
    return {
      ...vide,
      ...(initialCategorie ? { categorie: initialCategorie } : {}),
      ...(initialTypeCout ? { type_cout: initialTypeCout } : {}),
    };
  }
  return vide;
}

export default function ProductFormModal({
  open,
  type,
  initial = null,
  initialCategorie,
  typeCoutDefaut,
  initialTypeCout,
  importInitialUrl = "",
  importCandidates = null,
  importContextKey,
  onClose,
  onSave,
}: ProductFormModalProps) {
  const [values, setValues] = useState<ProductDraft>(() =>
    valeurInitiale(type, initial, typeCoutDefaut, initialCategorie, initialTypeCout)
  );
  const [activeTab, setActiveTab] = useState<Onglet>("general");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cadencesMo, setCadencesMo] = useState<CadencesTempsPose>({ ...CADENCES_DEFAUT });
  const [tempsUnitaireH, setTempsUnitaireH] = useState<string>("");
  const [presetCadenceId, setPresetCadenceId] = useState<string>("");
  const [puHtModifieManuellement, setPuHtModifieManuellement] = useState<boolean>(() => {
    if (
      initial &&
      (initial.kind === "BARDAGE" || initial.kind === "TERRASSE_ACCESSOIRE")
    ) {
      return parseNombreDecimal(initial.pu_ht) > 0;
    }
    return false;
  });
  const [lameRevientM2, setLameRevientM2] = useState<string>("");
  const [lameRevientUnit, setLameRevientUnit] = useState<string>("");
  const [lameVenteModifieManuellement, setLameVenteModifieManuellement] = useState<boolean>(() => {
    if (initial && initial.kind === "TERRASSE_LAME") {
      return (
        parseNombreDecimal(initial.prix_m2_ht) > 0 ||
        parseNombreDecimal(initial.prix_unitaire_lame) > 0
      );
    }
    return false;
  });

  useEffect(() => {
    if (open) {
      const initVal = valeurInitiale(
        type,
        initial,
        typeCoutDefaut,
        initialCategorie,
        initialTypeCout
      );
      setValues(initVal);
      setActiveTab("general");
      setTempsUnitaireH("");
      setPresetCadenceId("");
      setLameRevientM2("");
      setLameRevientUnit("");
      setLameVenteModifieManuellement(
        Boolean(
          initial &&
            initVal.kind === "TERRASSE_LAME" &&
            (parseNombreDecimal(initVal.prix_m2_ht) > 0 ||
              parseNombreDecimal(initVal.prix_unitaire_lame) > 0)
        )
      );
      setPuHtModifieManuellement(
        Boolean(
          initial &&
            (initVal.kind === "BARDAGE" || initVal.kind === "TERRASSE_ACCESSOIRE") &&
            parseNombreDecimal(initVal.pu_ht) > 0
        )
      );
    }
  }, [open, initial, type, typeCoutDefaut, initialCategorie, initialTypeCout]);

  useEffect(() => {
    if (!open || typeof supabase?.from !== "function") return;
    let actif = true;
    supabase
      .from("catalogue_temps")
      .select("nom_tache, temps_unitaire_heure, entreprise_id")
      .then(({ data, error }) => {
        if (!actif || error || !data) return;
        const tries = [...data].sort((a, b) => {
          if (a.entreprise_id && !b.entreprise_id) return 1;
          if (!a.entreprise_id && b.entreprise_id) return -1;
          return 0;
        });
        setCadencesMo(fusionnerCadencesDepuisCatalogueTemps(tries));
      });
    return () => {
      actif = false;
    };
  }, [open]);

  const { importUrl, setImportUrl, isScraping, scrape } = useScraping(type, (patch) => {
    setValues((prev) => appliquerPatch(prev, patch));
  });

  useEffect(() => {
    setImportUrl(open ? importInitialUrl : "");
  }, [open, importInitialUrl, importContextKey, type, setImportUrl]);

  if (!open) return null;

  const patch = (p: Record<string, unknown>) =>
    setValues((prev) => ({ ...prev, ...p } as ProductDraft));

  // Prestation = main-d'œuvre, quel que soit le catalogue ; côté Terrasse elle
  // reste stockée dans la table accessoires, distinguée par `type_cout`.
  const estMainOeuvre =
    (values.kind === "BARDAGE" || values.kind === "TERRASSE_ACCESSOIRE") &&
    values.type_cout === "main_oeuvre";
  const estPrestationAccessoire =
    values.kind === "TERRASSE_ACCESSOIRE" && values.type_cout === "main_oeuvre";

  const appliquerCalculMainOeuvre = (
    tempsStr: string,
    uniteCible: string,
    gammeCible: GammeMateriau,
    extraPatch?: Record<string, unknown>
  ) => {
    const res = calculerTarifMainOeuvre({
      tempsUnitaireH: parseNombreDecimal(tempsStr),
      unite: uniteCible,
      gamme: gammeCible,
      tauxHoraireVente: cadencesMo.taux_horaire_vente_ht,
      tauxHoraireCharge: cadencesMo.taux_horaire_charge_ht,
    });
    if (!res.estHoraire && res.tempsUnitaireH <= 0) {
      if (extraPatch) patch(extraPatch);
      return;
    }
    const puRevientStr = res.puRevient.toFixed(2);
    const puHtStr = res.puHt.toFixed(2);
    if (values.kind === "BARDAGE") {
      patch({
        ...(extraPatch ?? {}),
        pu_revient: puRevientStr,
        pu_ht: puHtStr,
        prix_ttc: (res.puHt * 1.2).toFixed(2).replace(".", ","),
      });
    } else {
      patch({
        ...(extraPatch ?? {}),
        pu_revient: puRevientStr,
        pu_ht: puHtStr,
      });
    }
  };

  // Synchronisation HT ↔ TTC (Bardage) + calcul automatique depuis Coût de revient HT.
  const modifierPuHt = (valeur: string) => {
    const n = parseNombreDecimal(valeur);
    setPuHtModifieManuellement(n > 0);
    if (values.kind === "BARDAGE") {
      patch({
        pu_ht: valeur,
        prix_ttc: valeur.trim() === "" ? "" : (n * 1.2).toFixed(2).replace(".", ","),
      });
      return;
    }
    patch({ pu_ht: valeur });
  };
  const modifierPrixTtc = (valeur: string) => {
    const n = parseNombreDecimal(valeur);
    setPuHtModifieManuellement(n > 0);
    patch({
      prix_ttc: valeur,
      pu_ht: valeur.trim() === "" ? "" : (n / 1.2).toFixed(2).replace(".", ","),
    });
  };
  const modifierPuRevient = (valeur: string) => {
    if (estMainOeuvre) {
      patch({ pu_revient: valeur });
      return;
    }
    const revient = parseNombreDecimal(valeur);
    const puHtActuel =
      values.kind === "BARDAGE" || values.kind === "TERRASSE_ACCESSOIRE"
        ? parseNombreDecimal(values.pu_ht)
        : 0;
    const doitAutoCalculer =
      (values.kind === "BARDAGE" || values.kind === "TERRASSE_ACCESSOIRE") &&
      (!puHtModifieManuellement || puHtActuel <= 0);

    if (!doitAutoCalculer) {
      patch({ pu_revient: valeur });
      return;
    }

    if (revient > 0) {
      const vente = calculerPrixVenteDepuisRevient(revient, values.gamme_qualite);
      const venteStr = vente.toFixed(2);
      if (values.kind === "BARDAGE") {
        patch({
          pu_revient: valeur,
          pu_ht: venteStr,
          prix_ttc: (vente * 1.2).toFixed(2).replace(".", ","),
        });
      } else {
        patch({ pu_revient: valeur, pu_ht: venteStr });
      }
      return;
    }

    if (values.kind === "BARDAGE") {
      patch({ pu_revient: valeur, pu_ht: "", prix_ttc: "" });
    } else {
      patch({ pu_revient: valeur, pu_ht: "" });
    }
  };
  const appliquerCoefGammeSurPuHt = (gammeCible?: GammeMateriau, coefForce?: number) => {
    if (values.kind !== "BARDAGE" && values.kind !== "TERRASSE_ACCESSOIRE") return;
    if (estMainOeuvre) return;
    const revient = parseNombreDecimal(values.pu_revient);
    if (revient <= 0) return;
    const vente =
      typeof coefForce === "number"
        ? Number((revient * coefForce).toFixed(2))
        : calculerPrixVenteDepuisRevient(revient, gammeCible ?? values.gamme_qualite);
    const venteStr = vente.toFixed(2);
    setPuHtModifieManuellement(false);
    if (values.kind === "BARDAGE") {
      patch({
        ...(gammeCible ? { gamme_qualite: gammeCible } : {}),
        pu_ht: venteStr,
        prix_ttc: (vente * 1.2).toFixed(2).replace(".", ","),
      });
    } else {
      patch({
        ...(gammeCible ? { gamme_qualite: gammeCible } : {}),
        pu_ht: venteStr,
      });
    }
  };

  const getSurfaceLameM2 = (): number => {
    if (values.kind !== "TERRASSE_LAME") return 0;
    const l = values.longueur_mm ?? 0;
    const w = values.largeur_utile_mm ?? 0;
    return l > 0 && w > 0 ? (l * w) / 1_000_000 : 0;
  };

  const appliquerCalculLameDepuisRevient = (
    revM2: number,
    revLame: number,
    gammeCible?: GammeMateriau,
    forcer = false
  ) => {
    if (values.kind !== "TERRASSE_LAME") return;
    const surfaceM2 = getSurfaceLameM2();
    const gamme = gammeCible ?? normaliserGammeMateriau(values.gamme_qualite);
    const venteVide =
      parseNombreDecimal(values.prix_m2_ht) <= 0 &&
      parseNombreDecimal(values.prix_unitaire_lame) <= 0;
    if (!forcer && lameVenteModifieManuellement && !venteVide) {
      if (gammeCible) patch({ gamme_qualite: gammeCible });
      return;
    }
    const venteM2 =
      revM2 > 0
        ? calculerPrixVenteDepuisRevient(revM2, gamme)
        : surfaceM2 > 0 && revLame > 0
          ? Number((calculerPrixVenteDepuisRevient(revLame, gamme) / surfaceM2).toFixed(2))
          : 0;
    const venteLame =
      revLame > 0
        ? calculerPrixVenteDepuisRevient(revLame, gamme)
        : surfaceM2 > 0 && venteM2 > 0
          ? Number((venteM2 * surfaceM2).toFixed(2))
          : 0;

    setLameVenteModifieManuellement(false);
    patch({
      ...(gammeCible ? { gamme_qualite: gammeCible } : {}),
      prix_m2_ht: venteM2 > 0 ? venteM2.toFixed(2) : "",
      prix_unitaire_lame: venteLame > 0 ? venteLame.toFixed(2) : "",
    });
  };

  const modifierLameRevientM2 = (valeur: string) => {
    setLameRevientM2(valeur);
    const revM2 = parseNombreDecimal(valeur);
    const surfaceM2 = getSurfaceLameM2();
    const revLame = surfaceM2 > 0 && revM2 > 0 ? Number((revM2 * surfaceM2).toFixed(2)) : 0;
    if (surfaceM2 > 0) {
      setLameRevientUnit(revLame > 0 ? revLame.toFixed(2) : "");
    }
    appliquerCalculLameDepuisRevient(revM2, revLame);
  };

  const modifierLameRevientUnit = (valeur: string) => {
    setLameRevientUnit(valeur);
    const revLame = parseNombreDecimal(valeur);
    const surfaceM2 = getSurfaceLameM2();
    const revM2 = surfaceM2 > 0 && revLame > 0 ? Number((revLame / surfaceM2).toFixed(2)) : 0;
    if (surfaceM2 > 0) {
      setLameRevientM2(revM2 > 0 ? revM2.toFixed(2) : "");
    }
    appliquerCalculLameDepuisRevient(revM2, revLame);
  };

  const modifierLamePrixM2 = (valeur: string) => {
    const n = parseNombreDecimal(valeur);
    setLameVenteModifieManuellement(n > 0);
    const surfaceM2 = getSurfaceLameM2();
    if (surfaceM2 > 0) {
      patch({
        prix_m2_ht: valeur,
        prix_unitaire_lame: n > 0 ? (n * surfaceM2).toFixed(2) : "",
      });
    } else {
      patch({ prix_m2_ht: valeur });
    }
  };

  const modifierLamePrixUnitaire = (valeur: string) => {
    const n = parseNombreDecimal(valeur);
    setLameVenteModifieManuellement(n > 0);
    const surfaceM2 = getSurfaceLameM2();
    if (surfaceM2 > 0) {
      patch({
        prix_unitaire_lame: valeur,
        prix_m2_ht: n > 0 ? (n / surfaceM2).toFixed(2) : "",
      });
    } else {
      patch({ prix_unitaire_lame: valeur });
    }
  };

  const modifierGammeQualite = (nouvelleGamme: GammeMateriau) => {
    if (estMainOeuvre) {
      const uniteMo =
        values.kind === "BARDAGE"
          ? values.unite
          : values.kind === "TERRASSE_ACCESSOIRE"
            ? values.unite_mesure
            : "U";
      appliquerCalculMainOeuvre(tempsUnitaireH, uniteMo, nouvelleGamme, {
        gamme_qualite: nouvelleGamme,
      });
      return;
    }
    if (values.kind === "TERRASSE_LAME") {
      const revM2 = parseNombreDecimal(lameRevientM2);
      const revLame = parseNombreDecimal(lameRevientUnit);
      if (revM2 > 0 || revLame > 0) {
        appliquerCalculLameDepuisRevient(revM2, revLame, nouvelleGamme, true);
        return;
      }
      patch({ gamme_qualite: nouvelleGamme });
      return;
    }
    if (
      (values.kind === "BARDAGE" || values.kind === "TERRASSE_ACCESSOIRE") &&
      parseNombreDecimal(values.pu_revient) > 0
    ) {
      appliquerCoefGammeSurPuHt(nouvelleGamme);
      return;
    }
    patch({ gamme_qualite: nouvelleGamme });
  };
  const afficheDimensions = values.kind !== "TERRASSE_ACCESSOIRE" && !estMainOeuvre;
  const contexteGamme = estContexteOssature({
    categorie:
      values.kind === "TERRASSE_ACCESSOIRE" || values.kind === "BARDAGE"
        ? values.categorie
        : undefined,
    famille: values.kind === "BARDAGE" ? values.famille_label : undefined,
    designation: values.designation,
    materiau: values.kind === "TERRASSE_LAME" ? values.type_material : undefined,
  });

  const titre = (() => {
    if (values.kind === "TERRASSE_LAME") return initial ? "Modifier la lame" : "Nouvelle lame";
    if (values.kind === "TERRASSE_ACCESSOIRE") {
      if (estPrestationAccessoire) return initial ? "Modifier la prestation" : "Nouvelle prestation";
      return initial ? "Modifier l'accessoire" : "Nouvel accessoire";
    }
    if (estMainOeuvre) return initial ? "Modifier la main-d'œuvre" : "Nouvelle Main-d'œuvre";
    return initial ? "Modifier le matériau" : "Nouveau matériau";
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!values.designation.trim()) {
      alert("La désignation est obligatoire.");
      return;
    }
    setIsSubmitting(true);
    try {
      await onSave(values);
    } finally {
      setIsSubmitting(false);
    }
  };

  const ongletBtn = (id: Onglet, libelle: string) => (
    <button
      type="button"
      onClick={() => setActiveTab(id)}
      className={`pb-2 text-sm font-medium border-b-2 transition-colors ${
        activeTab === id
          ? "border-cyan-500 text-white"
          : "border-transparent text-gray-500 hover:text-gray-300"
      }`}
    >
      {libelle}
    </button>
  );

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center p-2 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-xl border border-[#3f3f46] bg-[#18181b] shadow-2xl flex flex-col max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b border-[#3f3f46] bg-[#111827] shrink-0">
          <h2 className="text-xl font-bold text-white">{titre}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-white" aria-label="Fermer">
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Onglets */}
        <div className="flex px-4 pt-2 border-b border-[#3f3f46] space-x-4 bg-[#111827]">
          {ongletBtn("general", "Général")}
          {afficheDimensions &&
            ongletBtn("dimensions", values.kind === "BARDAGE" ? "Dimensions & Décor" : "Dimensions")}
          {ongletBtn("tarifs", "Tarifs")}
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
          <div className="p-4 overflow-y-auto flex-1 flex flex-col gap-3">
            {/* ── Bloc Auto-remplir (tous types) ───────────────────────── */}
            {activeTab === "general" && !estMainOeuvre && (
              <div className="bg-[#111827] border border-cyan-500/40 p-4 rounded-lg">
                {importCandidates && (
                  <details className="mb-3 text-sm text-amber-200">
                    <summary>Données candidates reçues — à vérifier</summary>
                    <dl>
                      {Object.entries(importCandidates)
                        .filter(([, valeur]) => Boolean(valeur))
                        .map(([cle, valeur]) => (
                          <div key={cle}>
                            <dt>{({
                              prix: "Prix détecté",
                              fabricant: "Fabricant",
                              reference: "Référence",
                              unite: "Unité candidate",
                              fournisseur: "Fournisseur",
                            } as const)[cle as keyof ProductImportCandidates]}</dt>
                            <dd>{valeur}</dd>
                          </div>
                        ))}
                    </dl>
                    <p>
                      Ces valeurs ne sont pas vérifiées et restent séparées
                      du brouillon. Le prix n’a ni unité ni base HT/TTC établie.
                    </p>
                  </details>
                )}
                <label htmlFor="chp-auto-url" className="block text-xs font-semibold text-cyan-400 mb-2">
                  ⚡ Auto-remplir via une adresse Web (Optionnel)
                </label>
                <div className="flex gap-2">
                  <input
                    id="chp-auto-url"
                    type="url"
                    placeholder="Collez l'URL d'un produit (Leroy Merlin, Point.P...)"
                    value={importUrl}
                    onChange={(e) => setImportUrl(e.target.value)}
                    className="flex-1 rounded border border-cyan-500/50 bg-[#27272a] p-2 text-sm text-white focus:border-cyan-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={scrape}
                    disabled={isScraping || !importUrl}
                    className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded text-sm font-bold disabled:opacity-50"
                  >
                    {isScraping ? "Recherche..." : "Importer"}
                  </button>
                </div>
              </div>
            )}

            {/* ── GÉNÉRAL ──────────────────────────────────────────────── */}
            {activeTab === "general" && values.kind === "BARDAGE" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="chp-type-presta" className={labelCls}>Type de prestation</label>
                    <select
                      id="chp-type-presta"
                      value={values.type_cout}
                      onChange={(e) =>
                        patch({ type_cout: e.target.value === "main_oeuvre" ? "main_oeuvre" : "matiere" })
                      }
                      className={inputCls}
                    >
                      <option value="matiere">Matériau (fourniture)</option>
                      <option value="main_oeuvre">Main-d&apos;œuvre (prestation)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="chp-famille" className={labelCls}>Famille Professionnelle</label>
                    <select
                      id="chp-famille"
                      required
                      value={values.famille_label}
                      onChange={(e) => {
                        patch({ famille_label: e.target.value, categorie: e.target.value });
                      }}
                      className={inputCls}
                    >
                      <option value="">Sélectionner une famille</option>
                      <option value="Ossature & Fixations">Ossature &amp; Fixations</option>
                      <option value="Isolation & Étanchéité">Isolation &amp; Étanchéité</option>
                      <option value="Parements & Bardages">Parements &amp; Bardages</option>
                      <option value="Profilés & Finitions">Profilés &amp; Finitions</option>
                      <option value="Main-d'œuvre">Main-d&apos;œuvre</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="chp-designation" className={labelCls}>Désignation (titre de la fiche)</label>
                  <input
                    id="chp-designation"
                    required
                    type="text"
                    value={values.designation}
                    onChange={(e) => patch({ designation: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="chp-description" className={labelCls}>Description</label>
                  <textarea
                    id="chp-description"
                    rows={2}
                    value={values.description}
                    onChange={(e) => patch({ description: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="chp-designation-devis" className="block text-xs font-semibold text-cyan-400 mb-1">
                    Désignation complète pour le devis (Normes DTU, ACERMI...)
                  </label>
                  <textarea
                    id="chp-designation-devis"
                    rows={3}
                    value={values.designation_devis}
                    onChange={(e) => patch({ designation_devis: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </>
            )}

            {activeTab === "general" && values.kind === "TERRASSE_LAME" && (
              <>
                <div>
                  <label htmlFor="chp-designation-lame" className={labelCls}>Désignation</label>
                  <input
                    id="chp-designation-lame"
                    required
                    type="text"
                    value={values.designation}
                    onChange={(e) => patch({ designation: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="chp-description-lame" className={labelCls}>Description</label>
                  <textarea
                    id="chp-description-lame"
                    rows={2}
                    value={values.description}
                    onChange={(e) => patch({ description: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="chp-ref-fournisseur" className={labelCls}>Référence fournisseur</label>
                    <input
                      id="chp-ref-fournisseur"
                      type="text"
                      value={values.reference_fournisseur}
                      onChange={(e) => patch({ reference_fournisseur: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="chp-essence" className={labelCls}>Essence</label>
                    <input
                      id="chp-essence"
                      type="text"
                      placeholder="ex : Ipé, Teck..."
                      value={values.essence}
                      onChange={(e) => patch({ essence: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="chp-type-material" className={labelCls}>Type de matériau</label>
                  <select
                    id="chp-type-material"
                    value={values.type_material}
                    onChange={(e) => patch({ type_material: e.target.value as TypeMaterialTerrasse | "" })}
                    className={inputCls}
                  >
                    <option value="">Sélectionner...</option>
                    {ENUMS_TYPE_MATERIAL.map((m) => (
                      <option key={m} value={m}>{LIBELLES_TYPE_MATERIAL[m]}</option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {activeTab === "general" && (
              <div className="rounded-lg border border-[#3f3f46] bg-[#111827] p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="chp-gamme-qualite" className="text-xs font-bold uppercase tracking-wider text-slate-300">
                    {contexteGamme === "ossature"
                      ? "Classe d'emploi bois (EN 335)"
                      : "Gamme matériau (Qualité & Positionnement)"}
                  </label>
                  <span className="text-[11px] font-semibold text-[#a1a1aa]">
                    Pose ×{GAMME_MATERIAU_CONFIG[normaliserGammeMateriau(values.gamme_qualite)].coefTempsPose.toFixed(2)} · Marge cible ×{GAMME_MATERIAU_CONFIG[normaliserGammeMateriau(values.gamme_qualite)].margeCibleDefaut.toFixed(2)}
                  </span>
                </div>
                <select
                  id="chp-gamme-qualite"
                  value={normaliserGammeMateriau(values.gamme_qualite)}
                  onChange={(e) =>
                    modifierGammeQualite(normaliserGammeMateriau(e.target.value))
                  }
                  className="w-full rounded-lg border border-[#3f3f46] bg-[#27272a] p-2 text-sm font-medium text-slate-100 focus:border-[#D96B27] focus:outline-none"
                >
                  {GAMMES_MATERIAU_ORDRE.map((g) => {
                    const lib = getGammeLibellesContextuels(g, contexteGamme);
                    const label =
                      contexteGamme === "ossature" || lib.labelClient === lib.labelInterne
                        ? lib.labelInterne
                        : `${lib.labelClient} / ${lib.labelInterne}`;
                    return (
                      <option key={g} value={g} className="bg-[#27272a] text-slate-100">
                        {label}
                      </option>
                    );
                  })}
                </select>
                <p className="text-[11px] text-[#a1a1aa]">
                  {getGammeLibellesContextuels(normaliserGammeMateriau(values.gamme_qualite), contexteGamme).description}
                </p>
              </div>
            )}

            {activeTab === "general" && values.kind === "TERRASSE_ACCESSOIRE" && (
              <>
                <div>
                  <label htmlFor="chp-type-presta-acc" className={labelCls}>Type de prestation</label>
                  <select
                    id="chp-type-presta-acc"
                    value={values.type_cout}
                    onChange={(e) =>
                      patch({ type_cout: e.target.value === "main_oeuvre" ? "main_oeuvre" : "matiere" })
                    }
                    className={inputCls}
                  >
                    <option value="matiere">Matériau (fourniture)</option>
                    <option value="main_oeuvre">Main-d&apos;œuvre (prestation)</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="chp-designation-acc" className={labelCls}>Désignation</label>
                  <input
                    id="chp-designation-acc"
                    required
                    type="text"
                    value={values.designation}
                    onChange={(e) => patch({ designation: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="chp-description-acc" className={labelCls}>Description</label>
                  <textarea
                    id="chp-description-acc"
                    rows={2}
                    value={values.description}
                    onChange={(e) => patch({ description: e.target.value })}
                    className={inputCls}
                  />
                </div>
                {/* Champs propres à un accessoire PHYSIQUE : masqués pour une
                    prestation. Aucune donnée n'est effacée — les valeurs
                    éventuelles restent dans le brouillon et sont réécrites. */}
                {!estPrestationAccessoire && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="chp-categorie-acc" className={labelCls}>Catégorie</label>
                      <select
                        id="chp-categorie-acc"
                        value={values.categorie}
                        onChange={(e) => patch({ categorie: e.target.value as CatAccessoireTerrasse | "" })}
                        className={inputCls}
                      >
                        <option value="">Sélectionner...</option>
                        {ENUMS_CAT_ACCESSOIRE.map((c) => (
                          <option key={c} value={c}>{LIBELLES_ACCESSOIRE[c]}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="chp-conditionnement" className={labelCls}>Conditionnement</label>
                      <input
                        id="chp-conditionnement"
                        type="text"
                        value={values.conditionnement}
                        onChange={(e) => patch({ conditionnement: e.target.value })}
                        className={inputCls}
                      />
                    </div>
                  </div>
                )}
                <div>
                  <label htmlFor="chp-unite-mesure" className={labelCls}>Unité de mesure</label>
                  <input
                    id="chp-unite-mesure"
                    type="text"
                    placeholder={estPrestationAccessoire ? "ex : heure, m² posé" : "ex : boîte de 100"}
                    value={values.unite_mesure}
                    onChange={(e) => patch({ unite_mesure: e.target.value })}
                    className={inputCls}
                  />
                </div>
                {!estPrestationAccessoire && (
                  <div>
                    <label htmlFor="chp-materiel-compatibles" className={labelCls}>
                      Matériaux compatibles (types, séparés par des virgules)
                    </label>
                    <input
                      id="chp-materiel-compatibles"
                      type="text"
                      placeholder="ex : BOIS_NATUREL, COMPOSITE"
                      value={values.materiel_compatibles.join(", ")}
                      onChange={(e) =>
                        patch({
                          materiel_compatibles: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className={inputCls}
                    />
                  </div>
                )}
              </>
            )}

            {/* ── DIMENSIONS ───────────────────────────────────────────── */}
            {activeTab === "dimensions" && afficheDimensions && values.kind === "BARDAGE" && (
              <>
                <div role="group" aria-labelledby="grp-1-marque-decor" className={blocCls}>
                  <div id="grp-1-marque-decor" className="px-2 text-xs font-bold uppercase tracking-widest text-gray-400">
                    1 · Marque &amp; Décor
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="chp-fabricant" className={labelCls}>Fabricant</label>
                      <input id="chp-fabricant" type="text" value={values.fabricant}
                        onChange={(e) => patch({ fabricant: e.target.value })} className={inputCls} />
                    </div>
                    <div>
                      <label htmlFor="chp-gamme" className={labelCls}>Gamme / Sous-Famille</label>
                      {values.famille_label === "Parements & Bardages" ? (
                        <select id="chp-gamme" value={values.gamme}
                          onChange={(e) => patch({ gamme: e.target.value })} className={inputCls}>
                          <option value="">Sélectionner...</option>
                          <option value="Bois Massif">Bois Massif</option>
                          <option value="Lame Composite">Lame Composite</option>
                          <option value="HPL (Trespa/Polyrey)">HPL (Trespa/Polyrey)</option>
                          <option value="Fibrociment">Fibrociment</option>
                        </select>
                      ) : (
                        <input id="chp-gamme" type="text" value={values.gamme}
                          onChange={(e) => patch({ gamme: e.target.value })} className={inputCls} />
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="chp-code-decor" className={labelCls}>Code Décor</label>
                      <input id="chp-code-decor" type="text" value={values.code_decor}
                        onChange={(e) => patch({ code_decor: e.target.value })} className={inputCls} />
                    </div>
                    <div>
                      <label htmlFor="chp-couleur" className={labelCls}>Nom / Couleur du Décor</label>
                      <input id="chp-couleur" type="text" value={values.couleur}
                        onChange={(e) => patch({ couleur: e.target.value })} className={inputCls} />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="chp-code-ral" className={labelCls}>Code RAL</label>
                      <input id="chp-code-ral" type="text" value={values.code_ral}
                        onChange={(e) => patch({ code_ral: e.target.value })} className={inputCls} />
                    </div>
                    <div>
                      <label htmlFor="chp-finition" className={labelCls}>Finition</label>
                      <input id="chp-finition" type="text" value={values.finition}
                        onChange={(e) => patch({ finition: e.target.value })} className={inputCls} />
                    </div>
                  </div>
                </div>

                <div role="group" aria-labelledby="grp-2-dimensions" className={blocCls}>
                  <div id="grp-2-dimensions" className="px-2 text-xs font-bold uppercase tracking-widest text-gray-400">
                    2 · Dimensions &amp; Spécifications
                  </div>
                  <div className="space-y-3">
                    {values.dimensions_disponibles.map((dim, idx) => (
                      <div key={idx} className="flex items-center gap-3 bg-[#27272a] p-3 rounded-lg border border-[#3f3f46]/80">
                        <div className="flex-1 grid grid-cols-1 gap-3 sm:grid-cols-3">
                          {(["longueur_mm", "largeur_mm", "epaisseur_mm"] as const).map((champ) => (
                            <div key={champ}>
                              <label htmlFor={`chp-${champ}-${idx}`} className="block text-2xs uppercase text-gray-500 mb-1">
                                {champ === "longueur_mm" ? "Longueur" : champ === "largeur_mm" ? "Largeur" : "Épaisseur"} (mm)
                              </label>
                              <input
                                id={`chp-${champ}-${idx}`}
                                type="number"
                                min="0"
                                value={dim[champ] ?? ""}
                                onChange={(e) => {
                                  const dims = [...values.dimensions_disponibles];
                                  const valeur = e.target.value === "" ? null : parseFloat(e.target.value);
                                  dims[idx] = { ...dims[idx], [champ]: valeur };
                                  patch({ dimensions_disponibles: dims });
                                }}
                                className="w-full rounded border border-[#3f3f46] bg-[#27272a] px-2 py-1.5 text-sm text-slate-100 focus:border-[#D96B27] focus:outline-none"
                              />
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            patch({ dimensions_disponibles: values.dimensions_disponibles.filter((_, i) => i !== idx) })
                          }
                          className="mt-5 p-2 text-gray-500 hover:text-rose-400 hover:bg-rose-400/10 rounded-md"
                          aria-label={`Supprimer la dimension ${idx + 1}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() =>
                        patch({
                          dimensions_disponibles: [
                            ...values.dimensions_disponibles,
                            { longueur_mm: null, largeur_mm: null, epaisseur_mm: null },
                          ],
                        })
                      }
                      className="w-full py-2 border border-dashed border-slate-600 text-gray-400 rounded-lg text-sm hover:border-[#27272a] flex items-center justify-center gap-2"
                    >
                      <Plus className="h-4 w-4" /> Ajouter une dimension
                    </button>
                  </div>
                </div>
              </>
            )}

            {activeTab === "dimensions" && afficheDimensions && values.kind === "TERRASSE_LAME" && (
              <div className={blocCls}>
                <div className="px-2 text-xs font-bold uppercase tracking-widest text-gray-400">
                  Dimensions de la lame
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="chp-longueur" className={labelCls}>Longueur (mm)</label>
                    <input id="chp-longueur" type="number" min="0" value={values.longueur_mm ?? ""}
                      onChange={(e) => patch({ longueur_mm: e.target.value === "" ? null : Number(e.target.value) })}
                      className={inputCls} />
                  </div>
                  <div>
                    <label htmlFor="chp-largeur-utile" className={labelCls}>Largeur utile (mm)</label>
                    <input id="chp-largeur-utile" type="number" min="0" value={values.largeur_utile_mm ?? ""}
                      onChange={(e) => patch({ largeur_utile_mm: e.target.value === "" ? null : Number(e.target.value) })}
                      className={inputCls} />
                  </div>
                  <div>
                    <label htmlFor="chp-epaisseur" className={labelCls}>Épaisseur (mm)</label>
                    <input id="chp-epaisseur" type="number" min="20" max="30" value={values.epaisseur_mm ?? ""}
                      onChange={(e) => patch({ epaisseur_mm: e.target.value === "" ? null : Number(e.target.value) })}
                      className={inputCls} />
                    <p className="text-2xs text-gray-500 mt-1">Contrainte base : 20 à 30 mm.</p>
                  </div>
                </div>
              </div>
            )}

            {/* ── TARIFS ───────────────────────────────────────────────── */}
            {activeTab === "tarifs" && values.kind === "BARDAGE" && (
              <div role="group" aria-labelledby="grp-3-fournisseur-tarifs" className={blocCls}>
                <div id="grp-3-fournisseur-tarifs" className="px-2 text-xs font-bold uppercase tracking-widest text-gray-400">
                  {estMainOeuvre ? "Tarifs de la prestation" : "3 · Fournisseur & Tarifs"}
                </div>
                {/* Prestation (main-d'œuvre) : pas de fournisseur (achat de
                    fournitures). Unité de vente et prix restent — ce sont des
                    champs de tarification (heure, forfait…). Aucune donnée
                    n'est effacée : le brouillon garde `fournisseur`. */}
                <div className={`grid gap-3 ${estMainOeuvre ? "grid-cols-1" : "grid-cols-2"}`}>
                  {!estMainOeuvre && (
                    <div>
                      <label htmlFor="chp-fournisseur" className={labelCls}>Fournisseur</label>
                      <input id="chp-fournisseur" type="text" value={values.fournisseur}
                        onChange={(e) => patch({ fournisseur: e.target.value })} className={inputCls} />
                    </div>
                  )}
                  <div>
                    <label htmlFor="chp-unite" className={labelCls}>Unité de vente</label>
                    <select id="chp-unite" value={values.unite}
                      onChange={(e) => {
                        const newUnite = e.target.value;
                        if (estMainOeuvre) {
                          appliquerCalculMainOeuvre(
                            tempsUnitaireH,
                            newUnite,
                            normaliserGammeMateriau(values.gamme_qualite),
                            { unite: newUnite }
                          );
                        } else {
                          patch({ unite: newUnite });
                        }
                      }} className={inputCls}>
                      {UNITES_VENTE.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                </div>
                {estMainOeuvre && (() => {
                  const presets = getPresetsCadenceMainOeuvre(cadencesMo, "bardage");
                  return (
                    <div className="rounded-lg border border-[#3f3f46] bg-[#18181b] p-3 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="chp-cadence-preset" className={labelCls}>
                            Cadence rapide (catalogue_temps)
                          </label>
                          <select
                            id="chp-cadence-preset"
                            value={presetCadenceId}
                            onChange={(e) => {
                              const id = e.target.value;
                              setPresetCadenceId(id);
                              const preset = presets.find((p) => p.id === id);
                              if (!preset) return;
                              const tStr = String(preset.tempsH);
                              setTempsUnitaireH(tStr);
                              appliquerCalculMainOeuvre(
                                tStr,
                                preset.unite,
                                normaliserGammeMateriau(values.gamme_qualite),
                                { unite: preset.unite }
                              );
                            }}
                            className={inputCls}
                          >
                            <option value="">Choisir une cadence entreprise...</option>
                            {presets.map((p) => (
                              <option key={p.id} value={p.id} className="bg-[#27272a] text-slate-100">
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="chp-temps-unitaire-h" className={labelCls}>
                            Temps unitaire prévu (heures / {values.unite || "unité"})
                          </label>
                          <input
                            id="chp-temps-unitaire-h"
                            type="text"
                            inputMode="decimal"
                            placeholder="Ex: 0.65"
                            value={tempsUnitaireH}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTempsUnitaireH(val);
                              setPresetCadenceId("");
                              appliquerCalculMainOeuvre(
                                val,
                                values.unite,
                                normaliserGammeMateriau(values.gamme_qualite)
                              );
                            }}
                            className={inputCls}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label htmlFor="chp-pu-ht" className="text-xs font-semibold text-gray-400">
                        Prix Unitaire HT (€)
                      </label>
                      {!estMainOeuvre && parseNombreDecimal(values.pu_revient) > 0 && (
                        <button
                          type="button"
                          onClick={() => appliquerCoefGammeSurPuHt()}
                          className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20 transition-colors"
                        >
                          Appliquer coef ×{GAMME_MATERIAU_CONFIG[normaliserGammeMateriau(values.gamme_qualite)].margeCibleDefaut.toFixed(2)}
                        </button>
                      )}
                    </div>
                    <input id="chp-pu-ht" type="text" inputMode="decimal" value={values.pu_ht}
                      onChange={(e) => modifierPuHt(e.target.value)} className={inputCls} />
                  </div>
                  <div>
                    <label htmlFor="chp-pu-revient" className={labelCls}>Coût de revient HT (€)</label>
                    <input id="chp-pu-revient" type="text" inputMode="decimal" value={values.pu_revient}
                      onChange={(e) => modifierPuRevient(e.target.value)} className={inputCls} />
                  </div>
                </div>
                <div>
                  <label htmlFor="chp-prix-ttc" className={labelCls}>
                    Prix TTC (€) <span className="text-gray-500">(TVA 20%)</span>
                  </label>
                  <input id="chp-prix-ttc" type="text" inputMode="decimal" value={values.prix_ttc}
                    onChange={(e) => modifierPrixTtc(e.target.value)} className={inputCls} />
                </div>
                {(() => {
                  const vente = parseNombreDecimal(values.pu_ht);
                  const revient = parseNombreDecimal(values.pu_revient);
                  if (estMainOeuvre) {
                    const calc = calculerTarifMainOeuvre({
                      tempsUnitaireH: parseNombreDecimal(tempsUnitaireH),
                      unite: values.unite,
                      gamme: values.gamme_qualite,
                      tauxHoraireVente: cadencesMo.taux_horaire_vente_ht,
                      tauxHoraireCharge: cadencesMo.taux_horaire_charge_ht,
                    });
                    const marge = Number((vente - revient).toFixed(2));
                    const margePct = vente > 0 ? (marge / vente) * 100 : 0;
                    const fmtDec = (n: number) => n.toFixed(2).replace(".", ",");
                    return (
                      <div className="mt-2 rounded-lg border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs text-slate-300 space-y-1">
                        {(calc.estHoraire || calc.tempsUnitaireH > 0) ? (
                          <p className="leading-relaxed">
                            Cadence : <strong className="text-white">{fmtDec(calc.tempsUnitaireH)} h</strong> × coef pose{" "}
                            <strong className="text-white">{calc.coefTempsPose.toFixed(2)}</strong> ={" "}
                            <strong className="text-white">{fmtDec(calc.tempsAjusteH)} h</strong> • Revient :{" "}
                            <strong className="text-white">{fmtEuro(revient || calc.puRevient)} HT</strong> ({fmtDec(calc.tauxHoraireCharge)} €/h) • Vente :{" "}
                            <strong className="text-white">{fmtEuro(vente || calc.puHt)} HT</strong> ({fmtDec(calc.tauxHoraireVente)} €/h) •{" "}
                            <span className={`font-bold ${marge >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                              Marge : {marge >= 0 ? "+" : ""}{fmtEuro(marge)} HT ({margePct.toFixed(1)} %)
                            </span>
                          </p>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              Taux entreprise : Vente <strong className="text-white">{fmtDec(calc.tauxHoraireVente)} €/h</strong> · Chargé{" "}
                              <strong className="text-white">{fmtDec(calc.tauxHoraireCharge)} €/h</strong> · Coef pose{" "}
                              <strong className="text-white">×{calc.coefTempsPose.toFixed(2)}</strong>
                            </span>
                            {vente > 0 && revient > 0 && (
                              <span className={`font-bold ${marge >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                Marge : {marge >= 0 ? "+" : ""}{fmtEuro(marge)} HT ({margePct.toFixed(1)} %)
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }
                  const ind = calculerIndicateurMargeTarif(vente, revient, values.gamme_qualite, contexteGamme);
                  return (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs">
                      <span className="font-medium text-slate-300">
                        Coef gamme <strong className="text-white">{ind.labelClient}</strong> : ×{ind.coef.toFixed(2)}
                      </span>
                      {vente > 0 && revient > 0 ? (
                        <span className={`font-bold ${ind.margeEuro >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                          Marge : {ind.margeEuro >= 0 ? "+" : ""}{fmtEuro(ind.margeEuro)} HT ({ind.margePct.toFixed(1)} %)
                        </span>
                      ) : (
                        <span className="text-[#a1a1aa]">
                          Saisissez un coût de revient HT pour calculer le prix conseillé
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {activeTab === "tarifs" && values.kind === "TERRASSE_LAME" && (() => {
              const surfaceM2 = getSurfaceLameM2();
              const revM2 = parseNombreDecimal(lameRevientM2);
              const revLame = parseNombreDecimal(lameRevientUnit);
              const venteM2 = parseNombreDecimal(values.prix_m2_ht);
              const venteLame = parseNombreDecimal(values.prix_unitaire_lame);
              const ind = calculerIndicateurMargeTarif(
                venteM2 > 0 ? venteM2 : venteLame,
                venteM2 > 0 ? revM2 : revLame,
                values.gamme_qualite,
                contexteGamme
              );
              const aRevient = revM2 > 0 || revLame > 0;
              return (
                <div className={blocCls}>
                  <div className="flex items-center justify-between gap-2 px-1">
                    <span className="text-xs font-bold uppercase tracking-widest text-gray-400">
                      Fournisseur &amp; Tarifs
                    </span>
                    {surfaceM2 > 0 && (
                      <span className="text-[11px] font-mono text-[#a1a1aa]">
                        Surface lame : {surfaceM2.toFixed(3).replace(".", ",")} m²
                      </span>
                    )}
                  </div>
                  <div>
                    <label htmlFor="chp-fournisseur" className={labelCls}>Fournisseur</label>
                    <input id="chp-fournisseur" type="text" value={values.fournisseur}
                      onChange={(e) => patch({ fournisseur: e.target.value })} className={inputCls} />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="chp-lame-revient-m2" className={labelCls}>
                        Coût de revient au m² HT (€)
                      </label>
                      <input
                        id="chp-lame-revient-m2"
                        type="text"
                        inputMode="decimal"
                        placeholder="Ex: 48.00"
                        value={lameRevientM2}
                        onChange={(e) => modifierLameRevientM2(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label htmlFor="chp-lame-revient-unit" className={labelCls}>
                        Coût de revient à la lame HT (€)
                      </label>
                      <input
                        id="chp-lame-revient-unit"
                        type="text"
                        inputMode="decimal"
                        placeholder="Ex: 19.50"
                        value={lameRevientUnit}
                        onChange={(e) => modifierLameRevientUnit(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label htmlFor="chp-prix-m2" className="text-xs font-semibold text-gray-400">
                          Prix au m² HT (€)
                        </label>
                        {aRevient && (
                          <button
                            type="button"
                            onClick={() =>
                              appliquerCalculLameDepuisRevient(revM2, revLame, undefined, true)
                            }
                            className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20 transition-colors"
                          >
                            Appliquer coef ×{ind.coef.toFixed(2)}
                          </button>
                        )}
                      </div>
                      <input id="chp-prix-m2" type="text" inputMode="decimal" value={values.prix_m2_ht}
                        onChange={(e) => modifierLamePrixM2(e.target.value)} className={inputCls} />
                    </div>
                    <div>
                      <label htmlFor="chp-prix-lame" className={labelCls}>Prix à la lame HT (€)</label>
                      <input id="chp-prix-lame" type="text" inputMode="decimal" value={values.prix_unitaire_lame}
                        onChange={(e) => modifierLamePrixUnitaire(e.target.value)} className={inputCls} />
                    </div>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs">
                    <span className="font-medium text-slate-300">
                      Coef gamme <strong className="text-white">{ind.labelClient}</strong> : ×{ind.coef.toFixed(2)}
                    </span>
                    {ind.margeEuro !== 0 && ((venteM2 > 0 && revM2 > 0) || (venteLame > 0 && revLame > 0)) ? (
                      <span className={`font-bold ${ind.margeEuro >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                        Marge : {ind.margeEuro >= 0 ? "+" : ""}{fmtEuro(ind.margeEuro)} HT ({ind.margePct.toFixed(1)} %)
                      </span>
                    ) : (
                      <span className="text-[#a1a1aa]">
                        {surfaceM2 > 0
                          ? "Conversion m² ↔ lame synchronisée automatiquement"
                          : "Renseignez Longueur & Largeur utile pour synchroniser m² ↔ lame"}
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            {activeTab === "tarifs" && values.kind === "TERRASSE_ACCESSOIRE" && (
              <div className={blocCls}>
                <div className="px-2 text-xs font-bold uppercase tracking-widest text-gray-400">
                  {estPrestationAccessoire ? "Tarifs de la prestation" : "Fournisseur & Tarifs"}
                </div>
                {/* Prestation (main-d'œuvre) : ni fournisseur, ni achat de
                    fournitures / conditionnement. Aucune donnée n'est effacée —
                    les valeurs restent dans le brouillon et réapparaissent si
                    l'on repasse en « matiere ». */}
                {!estPrestationAccessoire && (
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="chp-fournisseur" className={labelCls}>Fournisseur</label>
                      <input id="chp-fournisseur" type="text" value={values.fournisseur}
                        onChange={(e) => patch({ fournisseur: e.target.value })} className={inputCls} />
                    </div>
                    <div>
                      <label htmlFor="chp-conditionnement-tarif" className={labelCls}>Conditionnement</label>
                      <input id="chp-conditionnement-tarif" type="text" value={values.conditionnement}
                        onChange={(e) => patch({ conditionnement: e.target.value })} className={inputCls} />
                    </div>
                  </div>
                )}
                {estPrestationAccessoire && (() => {
                  const presets = getPresetsCadenceMainOeuvre(cadencesMo, "terrasse");
                  return (
                    <div className="rounded-lg border border-[#3f3f46] bg-[#18181b] p-3 space-y-2.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="chp-cadence-preset-acc" className={labelCls}>
                            Cadence rapide (catalogue_temps)
                          </label>
                          <select
                            id="chp-cadence-preset-acc"
                            value={presetCadenceId}
                            onChange={(e) => {
                              const id = e.target.value;
                              setPresetCadenceId(id);
                              const preset = presets.find((p) => p.id === id);
                              if (!preset) return;
                              const tStr = String(preset.tempsH);
                              setTempsUnitaireH(tStr);
                              appliquerCalculMainOeuvre(
                                tStr,
                                preset.unite,
                                normaliserGammeMateriau(values.gamme_qualite),
                                { unite_mesure: preset.unite }
                              );
                            }}
                            className={inputCls}
                          >
                            <option value="">Choisir une cadence entreprise...</option>
                            {presets.map((p) => (
                              <option key={p.id} value={p.id} className="bg-[#27272a] text-slate-100">
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="chp-temps-unitaire-h-acc" className={labelCls}>
                            Temps unitaire prévu (heures / {values.unite_mesure || "unité"})
                          </label>
                          <input
                            id="chp-temps-unitaire-h-acc"
                            type="text"
                            inputMode="decimal"
                            placeholder="Ex: 0.65"
                            value={tempsUnitaireH}
                            onChange={(e) => {
                              const val = e.target.value;
                              setTempsUnitaireH(val);
                              setPresetCadenceId("");
                              appliquerCalculMainOeuvre(
                                val,
                                values.unite_mesure || "U",
                                normaliserGammeMateriau(values.gamme_qualite)
                              );
                            }}
                            className={inputCls}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })()}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="chp-unite-mesure-tarif" className={labelCls}>Unité de mesure</label>
                    <input id="chp-unite-mesure-tarif" type="text" value={values.unite_mesure}
                      onChange={(e) => {
                        const newUnite = e.target.value;
                        if (estPrestationAccessoire) {
                          appliquerCalculMainOeuvre(
                            tempsUnitaireH,
                            newUnite || "U",
                            normaliserGammeMateriau(values.gamme_qualite),
                            { unite_mesure: newUnite }
                          );
                        } else {
                          patch({ unite_mesure: newUnite });
                        }
                      }} className={inputCls} />
                  </div>
                  {estPrestationAccessoire ? (
                    <div>
                      <label htmlFor="chp-pu-ht-acc" className={labelCls}>
                        Prix unitaire HT (€)
                      </label>
                      <input id="chp-pu-ht-acc" type="text" inputMode="decimal" value={values.pu_ht}
                        onChange={(e) => modifierPuHt(e.target.value)} className={inputCls} />
                    </div>
                  ) : (
                    <div>
                      <label htmlFor="chp-prix-conditionnement" className={labelCls}>Prix conditionnement HT (€)</label>
                      <input id="chp-prix-conditionnement" type="text" inputMode="decimal" value={values.prix_conditionnement}
                        onChange={(e) => patch({ prix_conditionnement: e.target.value })} className={inputCls} />
                    </div>
                  )}
                </div>
                {!estPrestationAccessoire && (() => {
                  const estFixation = values.categorie === "CLIP" || values.categorie === "VIS";
                  const vente = parseNombreDecimal(values.pu_ht);
                  const revient = parseNombreDecimal(values.pu_revient);
                  const ind = calculerIndicateurMargeTarif(vente, revient, values.gamme_qualite, contexteGamme);
                  return (
                    <>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                            <label htmlFor="chp-pu-ht-acc-mat" className="text-xs font-semibold text-gray-400">
                              Prix unitaire HT (€)
                            </label>
                            {revient > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => appliquerCoefGammeSurPuHt()}
                                  className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 hover:bg-amber-500/20 transition-colors"
                                >
                                  Appliquer coef ×{ind.coef.toFixed(2)}
                                </button>
                                {estFixation && (
                                  <button
                                    type="button"
                                    onClick={() => appliquerCoefGammeSurPuHt(undefined, 1.55)}
                                    className="rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300 hover:bg-cyan-500/20 transition-colors"
                                  >
                                    ×1.55 (Quincaillerie/Fixations)
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                          <input id="chp-pu-ht-acc-mat" type="text" inputMode="decimal" value={values.pu_ht}
                            onChange={(e) => modifierPuHt(e.target.value)} className={inputCls} />
                        </div>
                        <div>
                          <label htmlFor="chp-pu-revient-acc-mat" className={labelCls}>Coût de revient HT (€)</label>
                          <input id="chp-pu-revient-acc-mat" type="text" inputMode="decimal" value={values.pu_revient}
                            onChange={(e) => modifierPuRevient(e.target.value)} className={inputCls} />
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs">
                        <span className="font-medium text-slate-300">
                          {contexteGamme === "ossature" ? "Coef classe" : "Coef gamme"}{" "}
                          <strong className="text-white">{ind.labelClient}</strong> : ×{ind.coef.toFixed(2)}
                        </span>
                        {vente > 0 && revient > 0 ? (
                          <span className={`font-bold ${ind.margeEuro >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                            Marge : {ind.margeEuro >= 0 ? "+" : ""}{fmtEuro(ind.margeEuro)} HT ({ind.margePct.toFixed(1)} %)
                          </span>
                        ) : (
                          <span className="text-[#a1a1aa]">
                            Saisissez un coût de revient HT pour calculer le prix conseillé
                          </span>
                        )}
                      </div>
                    </>
                  );
                })()}
                {estPrestationAccessoire && (
                  <>
                    <div>
                      <label htmlFor="chp-pu-revient-acc" className={labelCls}>Coût de revient HT (€)</label>
                      <input id="chp-pu-revient-acc" type="text" inputMode="decimal" value={values.pu_revient}
                        onChange={(e) => modifierPuRevient(e.target.value)} className={inputCls} />
                    </div>
                    {(() => {
                      const vente = parseNombreDecimal(values.pu_ht);
                      const revient = parseNombreDecimal(values.pu_revient);
                      const calc = calculerTarifMainOeuvre({
                        tempsUnitaireH: parseNombreDecimal(tempsUnitaireH),
                        unite: values.unite_mesure || "U",
                        gamme: values.gamme_qualite,
                        tauxHoraireVente: cadencesMo.taux_horaire_vente_ht,
                        tauxHoraireCharge: cadencesMo.taux_horaire_charge_ht,
                      });
                      const marge = Number((vente - revient).toFixed(2));
                      const margePct = vente > 0 ? (marge / vente) * 100 : 0;
                      const fmtDec = (n: number) => n.toFixed(2).replace(".", ",");
                      return (
                        <div className="mt-2 rounded-lg border border-[#3f3f46] bg-[#27272a] px-3 py-2 text-xs text-slate-300">
                          {(calc.estHoraire || calc.tempsUnitaireH > 0) ? (
                            <p className="leading-relaxed">
                              Cadence : <strong className="text-white">{fmtDec(calc.tempsUnitaireH)} h</strong> × coef pose{" "}
                              <strong className="text-white">{calc.coefTempsPose.toFixed(2)}</strong> ={" "}
                              <strong className="text-white">{fmtDec(calc.tempsAjusteH)} h</strong> • Revient :{" "}
                              <strong className="text-white">{fmtEuro(revient || calc.puRevient)} HT</strong> ({fmtDec(calc.tauxHoraireCharge)} €/h) • Vente :{" "}
                              <strong className="text-white">{fmtEuro(vente || calc.puHt)} HT</strong> ({fmtDec(calc.tauxHoraireVente)} €/h) •{" "}
                              <span className={`font-bold ${marge >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                Marge : {marge >= 0 ? "+" : ""}{fmtEuro(marge)} HT ({margePct.toFixed(1)} %)
                              </span>
                            </p>
                          ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span>
                                Taux entreprise : Vente <strong className="text-white">{fmtDec(calc.tauxHoraireVente)} €/h</strong> · Chargé{" "}
                                <strong className="text-white">{fmtDec(calc.tauxHoraireCharge)} €/h</strong> · Coef pose{" "}
                                <strong className="text-white">×{calc.coefTempsPose.toFixed(2)}</strong>
                              </span>
                              {vente > 0 && revient > 0 && (
                                <span className={`font-bold ${marge >= 0 ? "text-emerald-400" : "text-rose-400"}`}>
                                  Marge : {marge >= 0 ? "+" : ""}{fmtEuro(marge)} HT ({margePct.toFixed(1)} %)
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-[#3f3f46] flex justify-end gap-3 mt-auto shrink-0 bg-[#111827] rounded-b-xl">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="rounded-lg px-4 py-2 text-sm font-medium text-gray-300 hover:bg-[#18181b] disabled:opacity-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-600 disabled:opacity-50 transition-colors"
            >
              {isSubmitting ? (
                <span className="flex items-center gap-2">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                  Enregistrement...
                </span>
              ) : (
                <>
                  <Save className="h-4 w-4" /> Enregistrer
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
