import { calculerRetenueFacture, type LigneFacturation } from "@/lib/retenueCalculs";
import { fmtEuro } from "@/lib/financeCalculs";
import type { LigneDevis } from "@/lib/devisCalcul";

export type ModeRemise = "aucune" | "pourcentage" | "montant_ht";

function arrondir2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export interface ResumeRemise {
  aRemise: boolean;
  sousTotalHt: number;
  totalRemiseHt: number; // positif (montant déduit)
  totalHtRemise: number;
  libelle: string;
  mode: ModeRemise;
  valeur: number;
}

/**
 * Analyse les lignes d'un document (devis ou facture) pour séparer
 * le sous-total brut HT, la remise commerciale HT et le total HT remisé.
 */
export function extraireResumeRemise(
  lignes: ReadonlyArray<Partial<LigneDevis> & Partial<LigneFacturation>>
): ResumeRemise {
  let sousTotalHt = 0;
  let totalRemiseNeg = 0;
  const libelles: string[] = [];
  let modeDetecte: ModeRemise = "aucune";
  let valeurDetectee = 0;
  let aRemise = false;

  for (const l of lignes || []) {
    if (l.a_chiffrer) continue;
    const qte = Number(l.qte);
    const puHt = Number(l.pu_ht);
    if (!Number.isFinite(qte) || !Number.isFinite(puHt)) continue;

    if (l.type_ligne === "remise") {
      aRemise = true;
      totalRemiseNeg += qte * puHt;
      const des = typeof l.designation === "string" ? l.designation.trim() : "";
      const baseLibelle = des.replace(/\s*—\s*TVA\s*[\d.,]+\s*%$/i, "").trim();
      if (baseLibelle && !libelles.includes(baseLibelle)) {
        libelles.push(baseLibelle);
      }
      if (l.remise_mode === "pourcentage" || l.remise_mode === "montant_ht") {
        modeDetecte = l.remise_mode;
      }
      if (typeof l.remise_valeur === "number" && Number.isFinite(l.remise_valeur) && l.remise_valeur > 0) {
        valeurDetectee = l.remise_valeur;
      }
    } else {
      sousTotalHt += qte * puHt;
    }
  }

  const sousTotalArr = arrondir2(sousTotalHt);
  const totalRemiseHt = arrondir2(Math.abs(totalRemiseNeg));
  const totalHtRemise = arrondir2(Math.max(0, sousTotalArr - totalRemiseHt));

  if (aRemise && modeDetecte === "aucune") {
    modeDetecte = "montant_ht";
    valeurDetectee = totalRemiseHt;
  }

  return {
    aRemise,
    sousTotalHt: sousTotalArr,
    totalRemiseHt,
    totalHtRemise,
    libelle: libelles[0] || "Remise commerciale",
    mode: modeDetecte,
    valeur: valeurDetectee,
  };
}

export type ResultatLignesRemise =
  | {
      ok: true;
      lignesRemise: LigneDevis[];
      montantRemiseHt: number;
    }
  | {
      ok: false;
      erreur: string;
    };

/**
 * Construit les lignes de remise commerciale (type_ligne = "remise") réparties
 * proportionnellement par tranche de TVA (Règle H) afin qu'aucune tranche ni
 * aucun total net ne devienne négatif.
 */
export function construireLignesRemise(params: {
  lignesBase: ReadonlyArray<LigneDevis>;
  mode: ModeRemise;
  valeur: number;
  libelle?: string;
  tvaDefautPct?: number;
  autoliquidationTva?: boolean;
}): ResultatLignesRemise {
  const { lignesBase, mode, valeur, tvaDefautPct = 10, autoliquidationTva = false } = params;

  if (mode === "aucune" || !Number.isFinite(valeur) || valeur === 0) {
    return { ok: true, lignesRemise: [], montantRemiseHt: 0 };
  }

  const lignesHorsRemise = lignesBase.filter((l) => l.type_ligne !== "remise" && !l.a_chiffrer);
  const calculBrut = calculerRetenueFacture({
    lignes: lignesHorsRemise as LigneFacturation[],
    retenue_garantie_pct: 0,
    tva_defaut_pct: tvaDefautPct,
    autoliquidation_tva: autoliquidationTva,
  });

  const sousTotalHt = calculBrut.total_ht;
  if (sousTotalHt <= 0) {
    return {
      ok: false,
      erreur: "Impossible d'appliquer une remise sur un devis dont le sous-total HT est nul.",
    };
  }

  let montantRemiseHt = 0;
  if (mode === "pourcentage") {
    if (valeur <= 0 || valeur > 100) {
      return {
        ok: false,
        erreur: "Le pourcentage de remise doit être compris entre 0 et 100 %.",
      };
    }
    montantRemiseHt = arrondir2((sousTotalHt * valeur) / 100);
  } else {
    if (valeur <= 0) {
      return {
        ok: false,
        erreur: "Le montant de remise HT doit être supérieur à 0 €.",
      };
    }
    montantRemiseHt = arrondir2(valeur);
  }

  if (montantRemiseHt > sousTotalHt + 0.005) {
    return {
      ok: false,
      erreur: `La remise (${fmtEuro(montantRemiseHt)}) ne peut pas dépasser le sous-total HT (${fmtEuro(sousTotalHt)}).`,
    };
  }
  montantRemiseHt = Math.min(montantRemiseHt, sousTotalHt);

  const libelleBase =
    params.libelle?.trim() ||
    (mode === "pourcentage"
      ? `Remise commerciale (${valeur} %)`
      : "Remise commerciale");

  const tranchesPositives = calculBrut.tranches.filter((t) => t.base_ht > 0);
  if (tranchesPositives.length === 0) {
    return {
      ok: true,
      montantRemiseHt,
      lignesRemise: [
        {
          catalogue_id: null,
          designation: libelleBase,
          description: "",
          qte: 1,
          unite: "forfait",
          pu_ht: -montantRemiseHt,
          pu_revient: 0,
          type_cout: null,
          tva_pct: autoliquidationTva ? 0 : tvaDefautPct,
          a_chiffrer: false,
          type_ligne: "remise",
          remise_mode: mode,
          remise_valeur: valeur,
        },
      ],
    };
  }

  let resteARepartir = montantRemiseHt;
  const lignesRemise: LigneDevis[] = tranchesPositives.map((tranche, index) => {
    const estDerniere = index === tranchesPositives.length - 1;
    const partHt = estDerniere
      ? arrondir2(resteARepartir)
      : arrondir2((montantRemiseHt * tranche.base_ht) / sousTotalHt);
    resteARepartir = arrondir2(resteARepartir - partHt);

    const taux = autoliquidationTva ? 0 : tranche.taux_tva;
    return {
      catalogue_id: null,
      designation:
        tranchesPositives.length > 1
          ? `${libelleBase} — TVA ${taux} %`
          : libelleBase,
      description: "",
      qte: 1,
      unite: "forfait",
      pu_ht: -Math.abs(partHt),
      pu_revient: 0,
      type_cout: null,
      tva_pct: taux,
      a_chiffrer: false,
      type_ligne: "remise",
      remise_mode: mode,
      remise_valeur: valeur,
    };
  });

  return {
    ok: true,
    lignesRemise,
    montantRemiseHt,
  };
}

/**
 * Génère les lignes d'une facture d'acompte (pct%) à partir d'un devis,
 * en conservant la remise commerciale avec le même libellé et sa part proportionnelle
 * HT / TVA / TTC lorsqu'une remise est présente sur le devis.
 */
export function construireLignesAcompteDevis(params: {
  numeroDevis: string;
  objetDevis: string | null;
  pct: number;
  lignesDevis: ReadonlyArray<LigneDevis>;
  tvaDefautDevis: number;
  autoliquidationTva?: boolean;
}): LigneDevis[] {
  const {
    numeroDevis,
    objetDevis,
    pct,
    lignesDevis,
    tvaDefautDevis,
    autoliquidationTva = false,
  } = params;
  const ratio = pct / 100;
  const resume = extraireResumeRemise(lignesDevis);

  if (!resume.aRemise) {
    const montantHT = arrondir2(resume.sousTotalHt * ratio);
    return [
      {
        catalogue_id: null,
        designation: `Facture d'acompte (${pct}%) sur le devis n°${numeroDevis}`,
        description: objetDevis ?? undefined,
        qte: 1,
        unite: "forfait",
        pu_ht: montantHT,
        pu_revient: null,
        type_cout: null,
        tva_pct: autoliquidationTva ? 0 : tvaDefautDevis,
        a_chiffrer: false,
      },
    ];
  }

  // Devis avec remise : on ventile l'acompte sur les tranches brutes et on reprend
  // les lignes de remise proportionnellement (pct%) avec le même libellé.
  const lignesHorsRemise = lignesDevis.filter((l) => l.type_ligne !== "remise" && !l.a_chiffrer);
  const calculBrut = calculerRetenueFacture({
    lignes: lignesHorsRemise as LigneFacturation[],
    retenue_garantie_pct: 0,
    tva_defaut_pct: tvaDefautDevis,
    autoliquidation_tva: autoliquidationTva,
  });

  const tranchesBrutes = calculBrut.tranches.filter((t) => t.base_ht > 0);
  const lignesAcompte: LigneDevis[] =
    tranchesBrutes.length > 1
      ? tranchesBrutes.map((tranche) => ({
          catalogue_id: null,
          designation: `Facture d'acompte (${pct}%) sur le devis n°${numeroDevis} — TVA ${tranche.taux_tva} %`,
          description: objetDevis ?? undefined,
          qte: 1,
          unite: "forfait",
          pu_ht: arrondir2(tranche.base_ht * ratio),
          pu_revient: null,
          type_cout: null,
          tva_pct: autoliquidationTva ? 0 : tranche.taux_tva,
          a_chiffrer: false,
        }))
      : [
          {
            catalogue_id: null,
            designation: `Facture d'acompte (${pct}%) sur le devis n°${numeroDevis}`,
            description: objetDevis ?? undefined,
            qte: 1,
            unite: "forfait",
            pu_ht: arrondir2(resume.sousTotalHt * ratio),
            pu_revient: null,
            type_cout: null,
            tva_pct: autoliquidationTva ? 0 : (tranchesBrutes[0]?.taux_tva ?? tvaDefautDevis),
            a_chiffrer: false,
          },
        ];

  const lignesRemiseAcompte: LigneDevis[] = lignesDevis
    .filter((l) => l.type_ligne === "remise" && !l.a_chiffrer)
    .map((l) => ({
      ...l,
      catalogue_id: null,
      qte: 1,
      unite: "forfait",
      pu_ht: -Math.abs(arrondir2(Math.abs(Number(l.pu_ht) || 0) * Number(l.qte || 1) * ratio)),
      tva_pct: autoliquidationTva ? 0 : (l.tva_pct ?? tvaDefautDevis),
      a_chiffrer: false,
      type_ligne: "remise",
    }));

  return [...lignesAcompte, ...lignesRemiseAcompte];
}
