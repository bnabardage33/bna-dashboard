import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  creerLigneAChiffrer,
  typeCoutValide,
  type CoutType,
  type LigneDevis,
} from "@/lib/devisCalcul";
import { resoudrePrixOuvrage } from "@/lib/catalogue/resoudrePrix";

export type LigneBruteDevis = Partial<LigneDevis> & Record<string, unknown>;

export type CatalogueRowServeur = {
  id: string;
  designation: string;
  description: string | null;
  unite: string;
  pu_ht: number | null;
  pu_revient: number | null;
  type_cout: string | null;
  statut_vente?: string;
  statut_cout?: string;
};

export function estNombrePositif(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

export function texteNettoye(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * Charge le catalogue et les surcharges de prix d'une entreprise pour
 * normaliser les lignes d'un devis côté serveur.
 */
export async function chargerCatalogueEntreprise(
  entrepriseId: string
): Promise<Map<string, CatalogueRowServeur>> {
  const [{ data: catalogueData }, { data: surchargesData }] = await Promise.all([
    supabaseAdmin
      .from("catalogue_ouvrages")
      .select("id, designation, description, unite, pu_ht, pu_revient, type_cout"),
    supabaseAdmin
      .from("catalogue_ouvrages_prix")
      .select("ouvrage_id, pu_ht, pu_revient")
      .eq("entreprise_id", entrepriseId),
  ]);

  const surchargesMap = new Map(
    (surchargesData ?? []).map((s) => [s.ouvrage_id, s])
  );

  return new Map<string, CatalogueRowServeur>(
    (catalogueData ?? []).map((o) => {
      const resolu = resoudrePrixOuvrage(
        { pu_ht: o.pu_ht, pu_revient: o.pu_revient },
        surchargesMap.get(o.id)
      );
      return [
        o.id,
        {
          id: o.id,
          designation: o.designation,
          description: o.description,
          unite: o.unite,
          pu_ht: resolu.pu_ht,
          pu_revient: resolu.pu_revient,
          type_cout: o.type_cout,
          statut_vente: resolu.statut_vente,
          statut_cout: resolu.statut_cout,
        },
      ];
    })
  );
}

/**
 * Normalise une ligne de devis soumise au serveur (catalogue, manuelle ou remise).
 */
export function normaliserLigneDevisServeur(
  brute: LigneBruteDevis,
  catalogue: Map<string, CatalogueRowServeur>
): LigneDevis {
  const id = typeof brute.catalogue_id === "string" ? brute.catalogue_id.trim() : "";
  const zone_id = texteNettoye(brute.zone_id) || null;
  const type_ligne =
    brute.type_ligne === "frais_deplacement"
      ? "frais_deplacement"
      : brute.type_ligne === "remise"
        ? "remise"
        : null;
  const tvaLigne =
    typeof brute.tva_pct === "number" && Number.isFinite(brute.tva_pct)
      ? brute.tva_pct
      : undefined;

  if (!id) {
    if (!brute.a_chiffrer) {
      const designation = texteNettoye(brute.designation);
      const qte = estNombrePositif(brute.qte) ? (brute.qte as number) : null;
      const estRemise = type_ligne === "remise";
      const puValide =
        typeof brute.pu_ht === "number" &&
        Number.isFinite(brute.pu_ht) &&
        (estRemise ? brute.pu_ht < 0 : brute.pu_ht > 0);
      const pu = puValide ? (brute.pu_ht as number) : null;

      if (designation && qte !== null && pu !== null) {
        const remiseMode =
          brute.remise_mode === "pourcentage" || brute.remise_mode === "montant_ht"
            ? brute.remise_mode
            : null;
        const remiseValeur =
          typeof brute.remise_valeur === "number" && Number.isFinite(brute.remise_valeur)
            ? brute.remise_valeur
            : null;
        return {
          catalogue_id: null,
          designation,
          description: texteNettoye(brute.description) || "",
          qte,
          unite: texteNettoye(brute.unite) || "forfait",
          pu_ht: pu,
          pu_revient: null,
          type_cout: null,
          tva_pct: tvaLigne,
          a_chiffrer: false,
          zone_id,
          type_ligne,
          ...(estRemise ? { remise_mode: remiseMode, remise_valeur: remiseValeur } : {}),
        };
      }
    }
    return {
      ...creerLigneAChiffrer(
        texteNettoye(brute.designation) || "À CHIFFRER",
        texteNettoye(brute.description)
      ),
      zone_id,
    };
  }

  const ouvrage = catalogue.get(id);
  if (!ouvrage) {
    return {
      ...creerLigneAChiffrer(
        texteNettoye(brute.designation) || "À CHIFFRER",
        texteNettoye(brute.description) || `Référence inconnue dans le catalogue : ${id}`
      ),
      zone_id,
    };
  }

  let qte = typeof brute.qte === "number" && Number.isFinite(brute.qte) ? brute.qte : null;
  if (qte !== null && qte <= 0) qte = null;

  if (qte === null) {
    return {
      ...creerLigneAChiffrer(
        ouvrage.designation,
        texteNettoye(brute.description) || "Quantité manquante — à compléter."
      ),
      zone_id,
    };
  }

  if (ouvrage.pu_ht === null || ouvrage.statut_vente === "a_chiffrer") {
    return {
      ...creerLigneAChiffrer(
        ouvrage.designation,
        texteNettoye(brute.description) || ouvrage.description || "Tarif non renseigné — à chiffrer."
      ),
      zone_id,
    };
  }

  const uniteBas = ouvrage.unite.toLowerCase();
  if (
    uniteBas.includes("unit") ||
    uniteBas.includes("pièce") ||
    uniteBas.includes("piece") ||
    uniteBas === "u"
  ) {
    qte = Math.ceil(qte);
  }

  const type_cout: CoutType = typeCoutValide(ouvrage.type_cout)
    ? (ouvrage.type_cout as CoutType)
    : "matiere";

  return {
    catalogue_id: ouvrage.id,
    designation: ouvrage.designation,
    description: texteNettoye(brute.description) || ouvrage.description || "",
    qte,
    unite: ouvrage.unite,
    pu_ht: ouvrage.pu_ht,
    pu_revient: ouvrage.pu_revient,
    type_cout,
    tva_pct: tvaLigne,
    a_chiffrer: false,
    zone_id,
  };
}
