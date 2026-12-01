import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { resoudreTenant } from "@/lib/tenant";
import { calculerDevis } from "@/lib/devisCalcul";
import { validerTauxRetenue } from "@/lib/retenueCalculs";
import { extraireResumeRemise } from "@/lib/remiseCalculs";
import {
  chargerCatalogueEntreprise,
  estNombrePositif,
  normaliserLigneDevisServeur,
  texteNettoye,
  type LigneBruteDevis,
} from "@/lib/devisServeur";

/**
 * PATCH /api/devis/[id]
 *
 * Met à jour un devis au statut « brouillon » appartenant à l'entreprise courante
 * avec recalcul officiel côté serveur (catalogue, remise, marge, retenue).
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const tenant = await resoudreTenant();
  if (!tenant.ok) return tenant.reponse;

  const { id } = await params;

  try {
    const { data: existant, error: errExistant } = await supabaseAdmin
      .from("devis")
      .select("id, statut, entreprise_id")
      .eq("id", id)
      .eq("entreprise_id", tenant.entrepriseId)
      .maybeSingle();

    if (errExistant || !existant) {
      return NextResponse.json(
        { error: "Devis introuvable ou non rattaché à votre entreprise." },
        { status: 404 }
      );
    }

    if (existant.statut !== "brouillon") {
      return NextResponse.json(
        { error: "Seul un devis au statut « brouillon » peut être modifié." },
        { status: 400 }
      );
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Corps de requête invalide." }, { status: 400 });
    }

    const clientId = texteNettoye(body.client_id);
    if (!clientId) {
      return NextResponse.json({ error: "Client manquant." }, { status: 400 });
    }

    const { data: client } = await supabaseAdmin
      .from("clients")
      .select("id, entreprise_id")
      .eq("id", clientId)
      .eq("entreprise_id", tenant.entrepriseId)
      .maybeSingle();
    if (!client) {
      return NextResponse.json(
        { error: "Client introuvable ou non rattaché à votre entreprise." },
        { status: 404 }
      );
    }

    const lignesBrutes: LigneBruteDevis[] = Array.isArray(body.lignes) ? body.lignes : [];
    const catalogue = await chargerCatalogueEntreprise(tenant.entrepriseId);
    const lignes = lignesBrutes.map((l) => normaliserLigneDevisServeur(l, catalogue));

    let surface_m2: number | null = null;
    const chantierId = texteNettoye(body.chantier_id);
    if (chantierId) {
      const { data: chantier } = await supabaseAdmin
        .from("chantiers")
        .select("id, surface_m2, entreprise_id, client_id")
        .eq("id", chantierId)
        .eq("entreprise_id", tenant.entrepriseId)
        .maybeSingle();

      if (!chantier) {
        return NextResponse.json(
          { error: "Chantier introuvable ou non rattaché à votre entreprise." },
          { status: 404 }
        );
      }
      if (chantier.client_id && chantier.client_id !== clientId) {
        return NextResponse.json(
          { error: "Le client du devis ne correspond pas au client du chantier." },
          { status: 400 }
        );
      }
      if (chantier.surface_m2 && chantier.surface_m2 > 0) {
        surface_m2 = chantier.surface_m2;
      }
    }
    if (surface_m2 === null && estNombrePositif(body.surface_m2)) {
      surface_m2 = body.surface_m2;
    }

    let tauxRetenue = 0;
    try {
      tauxRetenue = validerTauxRetenue(body.retenue_garantie_pct ?? 0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Taux de retenue invalide.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const resumeRemise = extraireResumeRemise(lignes);
    if (resumeRemise.aRemise && resumeRemise.totalRemiseHt > resumeRemise.sousTotalHt + 0.01) {
      return NextResponse.json(
        { error: "La remise commerciale ne peut pas dépasser le sous-total HT du devis." },
        { status: 400 }
      );
    }

    const calculs = calculerDevis(lignes);

    const autoliquidationTva = Boolean(body.autoliquidation_tva);
    const sirenClient = texteNettoye(body.siren_client) || null;
    const tvaPct = autoliquidationTva
      ? 0
      : typeof body.tva_pct === "number" && Number.isFinite(body.tva_pct)
        ? body.tva_pct
        : 10;

    const { error: errUpdate } = await supabaseAdmin
      .from("devis")
      .update({
        client_id: clientId,
        chantier_id: chantierId || null,
        objet: texteNettoye(body.objet) || null,
        adresse_chantier: texteNettoye(body.adresse_chantier) || null,
        type_travaux: texteNettoye(body.type_travaux) || null,
        validite_jours:
          typeof body.validite_jours === "number" && Number.isFinite(body.validite_jours)
            ? body.validite_jours
            : null,
        delai_jours:
          typeof body.delai_jours === "number" && Number.isFinite(body.delai_jours)
            ? body.delai_jours
            : null,
        acompte_pct:
          typeof body.acompte_pct === "number" && Number.isFinite(body.acompte_pct)
            ? body.acompte_pct
            : null,
        tva_pct: tvaPct,
        autoliquidation_tva: autoliquidationTva,
        siren_client: sirenClient,
        lignes,
        total_ht: calculs.total_ht,
        cout_matiere_ht: calculs.cout_matiere_ht,
        cout_main_oeuvre_ht: calculs.cout_main_oeuvre_ht,
        marge_ht: calculs.marge_ht,
        marge_pct: calculs.marge_pct,
        surface_m2,
        retenue_garantie_pct: tauxRetenue,
      })
      .eq("id", id)
      .eq("entreprise_id", tenant.entrepriseId);

    if (errUpdate) {
      return NextResponse.json({ error: errUpdate.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, id, ...calculs });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Erreur PATCH /api/devis/[id]:", message);
    return NextResponse.json(
      { error: "Erreur serveur lors de la mise à jour du devis." },
      { status: 500 }
    );
  }
}
