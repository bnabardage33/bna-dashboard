import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import DocumentPDF, { type Client, type DocumentData, type Entreprise } from "@/components/DocumentPDF";
import { calculerDevis, type LigneDevis } from "@/lib/devisCalcul";
import { calculerRetenueFacture, type LigneFacturation } from "@/lib/retenueCalculs";
import {
  construireLignesAcompteDevis,
  construireLignesRemise,
  extraireResumeRemise,
} from "@/lib/remiseCalculs";

const lignesMultiTva: LigneDevis[] = [
  {
    catalogue_id: null,
    designation: "Pose terrasse bois",
    qte: 1,
    unite: "forfait",
    pu_ht: 500,
    pu_revient: 200,
    type_cout: "main_oeuvre",
    tva_pct: 10,
    a_chiffrer: false,
  },
  {
    catalogue_id: null,
    designation: "Fourniture pergola alu",
    qte: 1,
    unite: "forfait",
    pu_ht: 500,
    pu_revient: 300,
    type_cout: "matiere",
    tva_pct: 20,
    a_chiffrer: false,
  },
];

describe("remiseCalculs + calculerDevis + Règle H multi-TVA", () => {
  it("calcule une remise en pourcentage répartie par tranche de TVA", () => {
    const res = construireLignesRemise({
      lignesBase: lignesMultiTva,
      mode: "pourcentage",
      valeur: 10,
      libelle: "Remise fidélité 10 %",
      tvaDefautPct: 10,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.montantRemiseHt).toBe(100);
    expect(res.lignesRemise).toHaveLength(2);
    expect(res.lignesRemise[0].pu_ht).toBe(-50);
    expect(res.lignesRemise[0].tva_pct).toBe(10);
    expect(res.lignesRemise[1].pu_ht).toBe(-50);
    expect(res.lignesRemise[1].tva_pct).toBe(20);

    const toutes = [...lignesMultiTva, ...res.lignesRemise];
    const devisCalc = calculerDevis(toutes);
    expect(devisCalc.total_ht).toBe(900);
    expect(devisCalc.marge_ht).toBe(400);

    const fiscal = calculerRetenueFacture({
      lignes: toutes as LigneFacturation[],
      tva_defaut_pct: 10,
    });
    expect(fiscal.total_ht).toBe(900);
    expect(fiscal.total_tva).toBe(135); // 450*10% (45) + 450*20% (90)
    expect(fiscal.total_ttc).toBe(1035);
    expect(fiscal.net_a_payer_ttc).toBe(1035);
  });

  it("calcule une remise en montant fixe HT et refuse si > sous-total HT", () => {
    const invalide = construireLignesRemise({
      lignesBase: lignesMultiTva,
      mode: "montant_ht",
      valeur: 1200,
      libelle: "Remise excessive",
    });
    expect(invalide.ok).toBe(false);

    const valide = construireLignesRemise({
      lignesBase: lignesMultiTva,
      mode: "montant_ht",
      valeur: 200,
      libelle: "Remise commerciale 200 €",
    });
    expect(valide.ok).toBe(true);
    if (!valide.ok) return;

    const toutes = [...lignesMultiTva, ...valide.lignesRemise];
    const resume = extraireResumeRemise(toutes);
    expect(resume.aRemise).toBe(true);
    expect(resume.sousTotalHt).toBe(1000);
    expect(resume.totalRemiseHt).toBe(200);
    expect(resume.totalHtRemise).toBe(800);
    expect(resume.libelle).toBe("Remise commerciale 200 €");
  });

  it("ne produit jamais de total_ht négatif dans calculerDevis", () => {
    const lignesExcessives: LigneDevis[] = [
      ...lignesMultiTva,
      {
        catalogue_id: null,
        designation: "Remise",
        qte: 1,
        unite: "forfait",
        pu_ht: -5000,
        type_ligne: "remise",
        a_chiffrer: false,
      },
    ];
    expect(calculerDevis(lignesExcessives).total_ht).toBe(0);
  });
});

describe("Conversion devis -> facture d'acompte avec remise", () => {
  it("reprend la remise proportionnellement sur la facture d'acompte avec le même libellé", () => {
    const resRemise = construireLignesRemise({
      lignesBase: lignesMultiTva,
      mode: "pourcentage",
      valeur: 10,
      libelle: "Remise salon habitat",
    });
    expect(resRemise.ok).toBe(true);
    if (!resRemise.ok) return;

    const lignesDevis = [...lignesMultiTva, ...resRemise.lignesRemise];
    const lignesAcompte = construireLignesAcompteDevis({
      numeroDevis: "DEV-2026-0099",
      objetDevis: "Terrasse + Pergola",
      pct: 30,
      lignesDevis,
      tvaDefautDevis: 10,
    });

    const resumeAcompte = extraireResumeRemise(lignesAcompte);
    expect(resumeAcompte.aRemise).toBe(true);
    expect(resumeAcompte.sousTotalHt).toBe(300); // 30% de 1000
    expect(resumeAcompte.totalRemiseHt).toBe(30); // 30% de 100
    expect(resumeAcompte.totalHtRemise).toBe(270); // 30% de 900
    expect(resumeAcompte.libelle).toBe("Remise salon habitat");

    const fiscalAcompte = calculerRetenueFacture({
      lignes: lignesAcompte as LigneFacturation[],
      tva_defaut_pct: 10,
    });
    expect(fiscalAcompte.total_ht).toBe(270);
    expect(fiscalAcompte.total_tva).toBe(40.5); // 135*10% (13.5) + 135*20% (27)
    expect(fiscalAcompte.total_ttc).toBe(310.5);
  });
});

describe("DocumentPDF — Affichage sous-total, remise et total HT remisé", () => {
  const entreprise: Entreprise = {
    raison_sociale: "BNA Bâtiment",
    siret: "12345678900012",
    telephone: "0102030405",
    email: "contact@bna.fr",
    adresse: "10 rue des Artisans",
    code_postal: "75001",
    ville: "Paris",
    assurance: "Décennale AXA",
    iban: null,
    bic: null,
    mentions_legales: null,
    logo_url: null,
  };

  const client: Client = {
    nom: "Marie Martin",
    societe: null,
    adresse_facturation: "8 rue Pasteur",
    code_postal: "69007",
    ville: "Lyon",
    tel: null,
    email: null,
  };

  it("affiche Sous-total HT, la ligne de remise commerciale et Total HT remisé", () => {
    const doc: DocumentData = {
      kind: "devis",
      numero: "DEV-2026-0099",
      statut: "brouillon",
      date_emission: "2026-06-01",
      objet: "Terrasse + Pergola",
      adresse_chantier: "8 rue Pasteur, Lyon",
      type_travaux: "Aménagement extérieur",
      tva_pct: 10,
      lignes: [
        {
          designation: "Pose terrasse bois",
          qte: 1,
          unite: "forfait",
          pu_ht: 500,
          tva_pct: 10,
        },
        {
          designation: "Fourniture pergola alu",
          qte: 1,
          unite: "forfait",
          pu_ht: 500,
          tva_pct: 20,
        },
        {
          designation: "Remise salon habitat — TVA 10 %",
          qte: 1,
          unite: "forfait",
          pu_ht: -50,
          tva_pct: 10,
          type_ligne: "remise",
        },
        {
          designation: "Remise salon habitat — TVA 20 %",
          qte: 1,
          unite: "forfait",
          pu_ht: -50,
          tva_pct: 20,
          type_ligne: "remise",
        },
      ],
    };

    const html = renderToStaticMarkup(
      <DocumentPDF doc={doc} entreprise={entreprise} client={client} />
    );

    expect(html).toContain("Sous-total HT");
    expect(html).toContain("Remise salon habitat");
    expect(html).toContain("Total HT remisé");
    expect(html).toContain("TVA (10 %)");
    expect(html).toContain("TVA (20 %)");
    expect(html).toContain("TOTAL TTC");
  });
});
