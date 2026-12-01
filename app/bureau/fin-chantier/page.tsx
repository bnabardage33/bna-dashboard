// app/bureau/fin-chantier/page.tsx
"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import type { TablesInsert } from "@/types/supabase";
import { prochainNumero } from "@/lib/numerotationDocuments";
import SignaturePad from "@/components/SignaturePad";
import PVReceptionPDF, {
  PVReceptionData,
  Reserve,
  ChecklistRepli,
  StatutPV,
  EntrepriseInfo,
  ZoneMetre,
  PhotoFinChantier,
  NoticeEntretien,
} from "@/components/PVReceptionPDF";
import Image from "next/image";
import { Surface } from '@/components/ui/Surface';
import { FloatingActionButton } from '@/components/ui/FloatingActionButton';
import RetenueGarantieChantier from "@/components/RetenueGarantieChantier";
import {
  construireOuvragesCloture,
  construireOuvragesTerrasse,
  getDefaultsFinChantierParMetier,
  infererMetierDepuisTypeTravaux,
  normaliserMetierFinChantier,
  type MetierFinChantier,
} from "@/lib/finChantierMetier";

const BADGE_METIER_FIN: Record<MetierFinChantier, string> = {
  bardage: "border-blue-200 bg-sky-500/15 text-sky-300",
  terrasse: "border-amber-200 bg-amber-500/15 text-amber-300",
  cloture: "border-[#D96B27]/30 bg-[#D96B27]/10 text-[#D96B27]",
};

type PVRow = {
  id: string;
  numero: string;
  nom: string;
  chantier_id: string | null;
  client_id: string | null;
  devis_id: string | null;
  date_reception: string;
  statut: StatutPV;
  type_travaux: string | null;
  adresse_chantier: string | null;
  materiaux_utilises: string | null;
  zones_metres?: ZoneMetre[];
  photos?: PhotoFinChantier[];
  reserves: Reserve[];
  observations: string | null;
  notice_entretien?: NoticeEntretien;
  signature_client: string | null;
  signataire_client_nom: string | null;
  signature_entreprise: string | null;
  signataire_entreprise_nom: string | null;
  checklist_repli: ChecklistRepli;
  created_at: string;
  metier?: MetierFinChantier;
  // Données enrichies
  chantiers?: { nom: string | null; adresse_chantier: string | null; metier?: string | null } | null;
  clients?: { nom: string | null; email: string | null; telephone: string | null } | null;
  devis?: { numero: string | null } | null;
};

type ChantierOption = {
  id: string;
  nom: string | null;
  adresse_chantier: string | null;
  materiau_structurel: string | null;
  metier?: string | null;
  client_id: string;
  clients: { nom: string; adresse?: string | null; email?: string | null; telephone?: string | null } | null;
};

type OuvertureZoneRow = {
  largeur: number;
  hauteur: number;
  quantite?: number;
};

type ZoneSupabaseRow = {
  id: string;
  nom?: string | null;
  type?: string | null;
  largeur: number;
  hauteur_mur: number;
  hauteur_faite?: number | null;
  materiau?: string | null;
  ouvertures: unknown;
};

type ClientSupabaseRow = {
  id: string;
  nom: string | null;
  email: string | null;
  tel: string | null;
  adresse_facturation: string | null;
};

type DevisSupabaseRow = {
  id: string;
  numero: string | null;
};

type ChantierSupabaseRow = {
  id: string;
  nom: string | null;
  adresse_chantier: string | null;
  materiau_structurel: string | null;
  metier?: string | null;
  client_id: string | null;
};

const DEFAULT_REPLI: ChecklistRepli = {
  nettoyage: true,
  dechets_evacues: true,
  echafaudage_demonte: true,
  fiches_techniques_remises: true,
};

const DEFAULT_NOTICE: NoticeEntretien = {
  remise_fiches_techniques: true,
  remise_guide_entretien: true,
  remise_attestation_decennale: true,
  frequence_nettoyage_recommandee: "Lavage annuel à l'eau douce tiède et savon doux neutre (sans solvants ni haute pression)",
  controle_joints_recommande: "Inspection visuelle annuelle des bavettes, grilles anti-rongeurs et joints de dilatation",
};

const DEFAULT_ENTREPRISE: EntrepriseInfo = {
  raison_sociale: "BNA BARDAGE",
  siret: "921 456 789 00012",
  telephone: "05 56 00 00 00",
  email: "contact@bna-bardage.fr",
  adresse: "12 Rue de l'Artisanat",
  code_postal: "33000",
  ville: "Bordeaux",
  logo_url: null,
  assurance_decennale_nom: "AXA Courtage Construction",
  assurance_decennale_police: "DEC-2026-BNA-94820",
};

export default function FinChantierPage() {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [pvs, setPvs] = useState<PVRow[]>([]);
  const [chantiers, setChantiers] = useState<ChantierOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [recherche, setRecherche] = useState("");
  const [filtre, setFiltre] = useState<"tous" | "sans_reserve" | "avec_reserves" | "reserves_levees">("tous");
  const [filtreMetier, setFiltreMetier] = useState<"tous" | MetierFinChantier>("tous");

  // Modals
  const [modalFormOuvert, setModalFormOuvert] = useState(false);
  const [modalPdfOuvert, setModalPdfOuvert] = useState(false);
  const [modalReservesOuvert, setModalReservesOuvert] = useState(false);
  const [pvSelectionne, setPvSelectionne] = useState<PVRow | null>(null);
  const [vueOnglet, setVueOnglet] = useState<"pvs" | "retenues">("pvs");
  const [chantierRetenueId, setChantierRetenueId] = useState<string>("");
  const [modalRetenueChantier, setModalRetenueChantier] = useState<{ id: string; nom: string } | null>(null);

  // Formulaire d'édition / création
  const [formId, setFormId] = useState<string | null>(null);
  const [formChantierId, setFormChantierId] = useState("");
  const [formClientId, setFormClientId] = useState("");
  const [formDateReception, setFormDateReception] = useState("");
  const [formStatut, setFormStatut] = useState<StatutPV>("sans_reserve");
  const [formTypeTravaux, setFormTypeTravaux] = useState("Travaux de bardage et isolation extérieure (ITE)");
  const [formAdresseChantier, setFormAdresseChantier] = useState("");
  const [formMateriauxUtilises, setFormMateriauxUtilises] = useState("Panneaux HPL / Équerres Isolco 3000 P2 / Isolant Laine minérale");
  const [formObservations, setFormObservations] = useState("");
  const [formZonesMetres, setFormZonesMetres] = useState<ZoneMetre[]>([]);
  const [formPhotos, setFormPhotos] = useState<PhotoFinChantier[]>([]);
  const [formNoticeEntretien, setFormNoticeEntretien] = useState<NoticeEntretien>(DEFAULT_NOTICE);
  const [formReserves, setFormReserves] = useState<Reserve[]>([]);
  const [formChecklistRepli, setFormChecklistRepli] = useState<ChecklistRepli>(DEFAULT_REPLI);
  const [formSignClient, setFormSignClient] = useState<string | null>(null);
  const [formSignClientNom, setFormSignClientNom] = useState("");
  const [formSignEntreprise, setFormSignEntreprise] = useState<string | null>(null);
  const [formSignEntrepriseNom, setFormSignEntrepriseNom] = useState("BNA BARDAGE");
  const [sauvegardeEnCours, setSauvegardeEnCours] = useState(false);

  // Calcul des ouvrages / métrés d'un chantier selon son métier
  const chargerOuvragesPourChantier = useCallback(
    async (
      chId: string,
      metierRaw?: string | null
    ): Promise<{ zones: ZoneMetre[]; terrasseMobileActive: boolean }> => {
      if (!chId) return { zones: [], terrasseMobileActive: false };
      const metier = normaliserMetierFinChantier(metierRaw);
      try {
        if (metier === "terrasse") {
          const { data } = await supabase
            .from("chantier_terrasses")
            .select("*")
            .eq("chantier_id", chId)
            .maybeSingle();
          if (!data) return { zones: [], terrasseMobileActive: false };
          const zones = construireOuvragesTerrasse(data);
          const rt = (data.resultats_techniques || {}) as {
            terrasseMobile?: { active?: boolean };
          };
          return {
            zones,
            terrasseMobileActive: Boolean(rt?.terrasseMobile?.active),
          };
        }

        if (metier === "cloture") {
          const [{ data: cl }, { data: tr }] = await Promise.all([
            supabase
              .from("chantier_clotures")
              .select("*")
              .eq("chantier_id", chId)
              .maybeSingle(),
            supabase
              .from("chantier_cloture_troncons")
              .select("*")
              .eq("chantier_id", chId)
              .order("ordre", { ascending: true }),
          ]);
          return {
            zones: construireOuvragesCloture(cl, tr ?? []),
            terrasseMobileActive: false,
          };
        }

        const { data } = await supabase
          .from("chantier_zones")
          .select("*")
          .eq("chantier_id", chId)
          .order("created_at", { ascending: true });

        if (!data || data.length === 0) {
          return { zones: [], terrasseMobileActive: false };
        }

        const zones = data.map((z: ZoneSupabaseRow) => {
          const l = Number(z.largeur) || 0;
          const h = Number(z.hauteur_mur) || 0;
          const hf = Number(z.hauteur_faite) || 0;
          const isPignon = z.type === "pignon";
          const surfaceBrute = isPignon && hf > h ? l * h + (l * (hf - h)) / 2 : l * h;
          const surfaceOuvertures = ((z.ouvertures as OuvertureZoneRow[] | null) ?? []).reduce(
            (s: number, o: OuvertureZoneRow) =>
              s + (Number(o.largeur) || 0) * (Number(o.hauteur) || 0) * (Number(o.quantite) || 1),
            0
          );
          const surfaceNette = Math.max(0, surfaceBrute - surfaceOuvertures);

          return {
            id: z.id,
            nom: z.nom || "Zone",
            type: (z.type === "pignon" ? "pignon" : "facade") as "facade" | "pignon",
            largeur: l,
            hauteur_mur: h,
            hauteur_faite: z.hauteur_faite ? hf : null,
            surfaceBrute: Math.round(surfaceBrute * 100) / 100,
            surfaceOuvertures: Math.round(surfaceOuvertures * 100) / 100,
            surfaceNette: Math.round(surfaceNette * 100) / 100,
            materiau: z.materiau || "Bardage rapporté",
            unite: "m2" as const,
          };
        });
        return { zones, terrasseMobileActive: false };
      } catch {
        return { zones: [], terrasseMobileActive: false };
      }
    },
    []
  );

  // Chargement des données
  const chargerDonnees = useCallback(async () => {
    setLoading(true);
    const [pvsRes, chantiersRes, clientsRes, devisRes] = await Promise.all([
      supabase.from("pv_receptions").select("*").order("created_at", { ascending: false }),
      supabase.from("chantiers").select("id, nom, adresse_chantier, materiau_structurel, client_id, metier"),
      supabase.from("clients").select("id, nom, email, tel, adresse_facturation"),
      supabase.from("devis").select("id, numero"),
    ]);

    if (chantiersRes.error) {
      console.error("Erreur chargement chantiers:", chantiersRes.error);
    }

    const clientsMap = new Map((clientsRes.data || []).map((cl: ClientSupabaseRow) => [cl.id, cl]));
    const devisMap = new Map((devisRes.data || []).map((d: DevisSupabaseRow) => [d.id, d]));

    const chantiersFormatted: ChantierOption[] = (chantiersRes.data || []).map((c: ChantierSupabaseRow) => {
      const client = clientsMap.get(c.client_id || "") as { nom: string; adresse_facturation: string; email: string; tel: string } | undefined;
      return {
        id: c.id as string,
        nom: (c.nom as string) || "Chantier sans nom",
        adresse_chantier: c.adresse_chantier as string,
        materiau_structurel: c.materiau_structurel as string,
        metier: (c.metier as string) || "bardage",
        client_id: c.client_id as string,
        clients: client
          ? {
              nom: client.nom,
              adresse: client.adresse_facturation,
              email: client.email,
              telephone: client.tel,
            }
          : null,
      };
    });

// @ts-ignore
    setChantiers(chantiersFormatted);

    const chantiersMap = new Map(chantiersFormatted.map((c) => [c.id, c]));

    if (pvsRes.data) {
      const enrichis: PVRow[] = (pvsRes.data ?? []).map((r) => {
        const ch = chantiersMap.get(r.chantier_id as string) as ChantierOption | undefined;
        const cl = (clientsMap.get(r.client_id as string) || ch?.clients || {}) as {nom: string; email?: string; tel?: string} | undefined;
        const d = devisMap.get(r.devis_id as string);
        const metierResolu = normaliserMetierFinChantier(
          ch?.metier || infererMetierDepuisTypeTravaux(r.type_travaux)
        );
        return {
          ...r,
          nom: '',
          metier: metierResolu,
          zones_metres: (Array.isArray(r.zones_metres) ? r.zones_metres : []) as ZoneMetre[],
          photos: (Array.isArray(r.photos) ? r.photos : []) as PhotoFinChantier[],
          notice_entretien: (r.notice_entretien || DEFAULT_NOTICE) as NoticeEntretien,
          reserves: (Array.isArray(r.reserves) ? r.reserves : []) as Reserve[],
          checklist_repli: (r.checklist_repli || DEFAULT_REPLI) as ChecklistRepli,
          chantiers: ch ? { nom: ch.nom as string, adresse_chantier: ch.adresse_chantier as string, metier: ch.metier } : null,
          clients: cl ? { nom: cl.nom as string, email: (cl.email || '') as string, telephone: (cl.tel || '') as string } : null,
          devis: d ? { numero: d.numero as string } : null,
        } as PVRow;
      });
      setPvs(enrichis);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    chargerDonnees();
    setFormDateReception(new Date().toISOString().slice(0, 10));
  }, [chargerDonnees]);

  // Ouverture automatique si ?chantierId= est dans l'URL
  useEffect(() => {
    if (typeof window !== "undefined" && chantiers.length > 0) {
      const params = new URLSearchParams(window.location.search);
      const chId = params.get("chantierId");
      if (chId && !modalFormOuvert && !formId) {
        ouvrirNouveauPV(chId);
      }
    }
  }, [chantiers]);

  // Ouverture du formulaire pour un nouveau PV
  async function ouvrirNouveauPV(preselectedChantierId?: string) {
    setFormId(null);
    const targetChantierId = preselectedChantierId || chantiers[0]?.id || "";
    const ch = chantiers.find((c) => c.id === targetChantierId);
    const metierCh = normaliserMetierFinChantier(ch?.metier);

    const { zones, terrasseMobileActive } = targetChantierId
      ? await chargerOuvragesPourChantier(targetChantierId, metierCh)
      : { zones: [], terrasseMobileActive: false };

    const defaults = getDefaultsFinChantierParMetier(metierCh, {
      materiauStructurel: ch?.materiau_structurel,
      terrasseMobileActive,
    });

    setFormChantierId(targetChantierId);
    setFormClientId(ch?.client_id || "");
    setFormDateReception(new Date().toISOString().slice(0, 10));
    setFormStatut("sans_reserve");
    setFormTypeTravaux(defaults.typeTravaux);
    setFormAdresseChantier(ch?.adresse_chantier || "");
    setFormMateriauxUtilises(defaults.materiauxDefaut);
    setFormObservations("");
    setFormZonesMetres(zones);
    setFormPhotos([]);
    setFormNoticeEntretien(defaults.noticeEntretien);
    setFormReserves([]);
    setFormChecklistRepli(defaults.checklistRepli);
    setFormSignClient(null);
    setFormSignClientNom(ch?.clients?.nom || "");
    setFormSignEntreprise(null);
    setFormSignEntrepriseNom("BNA BTP");

    setModalFormOuvert(true);
  }

  // Ouverture du formulaire d'édition
  function ouvrirEditionPV(pv: PVRow) {
    setFormId(pv.id);
    setFormChantierId(pv.chantier_id || "");
    setFormClientId(pv.client_id || "");
    setFormDateReception(
      pv.date_reception ? pv.date_reception.slice(0, 10) : new Date().toISOString().slice(0, 10)
    );
    setFormStatut(pv.statut);
    setFormTypeTravaux(pv.type_travaux || "Travaux de bardage et isolation extérieure (ITE)");
    setFormAdresseChantier(pv.adresse_chantier || "");
    setFormMateriauxUtilises(pv.materiaux_utilises || "");
    setFormObservations(pv.observations || "");
    setFormZonesMetres(pv.zones_metres || []);
    setFormPhotos(pv.photos || []);
    setFormNoticeEntretien(pv.notice_entretien || DEFAULT_NOTICE);
    setFormReserves(pv.reserves || []);
    setFormChecklistRepli(pv.checklist_repli || DEFAULT_REPLI);
    setFormSignClient(pv.signature_client);
    setFormSignClientNom(pv.signataire_client_nom || pv.clients?.nom || "");
    setFormSignEntreprise(pv.signature_entreprise);
    setFormSignEntrepriseNom(pv.signataire_entreprise_nom || "BNA BARDAGE");

    setModalFormOuvert(true);
  }

  // Changement de chantier dans le formulaire -> auto-complète selon le métier
  async function handleChantierChange(chId: string) {
    setFormChantierId(chId);
    const ch = chantiers.find((c) => c.id === chId);
    const metierCh = normaliserMetierFinChantier(ch?.metier);
    const { zones, terrasseMobileActive } = await chargerOuvragesPourChantier(
      chId,
      metierCh
    );
    const defaults = getDefaultsFinChantierParMetier(metierCh, {
      materiauStructurel: ch?.materiau_structurel,
      terrasseMobileActive,
    });

    if (ch) {
      setFormClientId(ch.client_id || "");
      setFormAdresseChantier(ch.adresse_chantier || "");
      setFormSignClientNom(ch.clients?.nom || "");
      setFormTypeTravaux(defaults.typeTravaux);
      setFormMateriauxUtilises(defaults.materiauxDefaut);
      setFormNoticeEntretien(defaults.noticeEntretien);
      setFormChecklistRepli(defaults.checklistRepli);
    }
    setFormZonesMetres(zones);
  }

  // Gestion des photos annexes (jusqu'à 4)
  function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const file = files[0];
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      if (formPhotos.length < 4) {
        setFormPhotos([
          ...formPhotos,
          {
            id: crypto.randomUUID(),
            url: dataUrl,
            titre: `Cliché fin de chantier #${formPhotos.length + 1}`,
          },
        ]);
      }
    };
    reader.readAsDataURL(file);
  }

  function supprimerPhoto(id: string) {
    setFormPhotos(formPhotos.filter((p) => p.id !== id));
  }

  function modifierTitrePhoto(id: string, titre: string) {
    setFormPhotos(formPhotos.map((p) => (p.id === id ? { ...p, titre } : p)));
  }

  // Gestion dynamique des réserves
  function ajouterReserve() {
    const nouvelle: Reserve = {
      id: crypto.randomUUID(),
      designation: "",
      localisation: "Façade principale",
      date_limite: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10), // +15 jours
      levee: false,
    };
    setFormReserves([...formReserves, nouvelle]);
    if (formStatut === "sans_reserve") {
      setFormStatut("avec_reserves");
    }
  }

  function updateReserve(id: string, updates: Partial<Reserve>) {
    setFormReserves(formReserves.map((r) => (r.id === id ? { ...r, ...updates } : r)));
  }

  function supprimerReserve(id: string) {
    const filtre = formReserves.filter((r) => r.id !== id);
    setFormReserves(filtre);
    if (filtre.length === 0 && formStatut === "avec_reserves") {
      setFormStatut("sans_reserve");
    }
  }

  // Sauvegarde d'un PV
  async function handleSauvegarderPV(e: React.FormEvent) {
    e.preventDefault();
    setSauvegardeEnCours(true);

    try {
      if (formId) {
        // Mise à jour
        const { error } = await supabase
          .from("pv_receptions")
          .update({
            chantier_id: formChantierId || null,
            client_id: formClientId || null,
            date_reception: formDateReception,
            statut: formStatut,
            type_travaux: formTypeTravaux,
            adresse_chantier: formAdresseChantier,
            materiaux_utilises: formMateriauxUtilises,
            zones_metres: formZonesMetres,
            photos: formPhotos,
            notice_entretien: formNoticeEntretien,
            reserves: formReserves,
            observations: formObservations,
            checklist_repli: formChecklistRepli,
            signature_client: formSignClient,
            signataire_client_nom: formSignClientNom,
            signature_entreprise: formSignEntreprise,
            signataire_entreprise_nom: formSignEntrepriseNom,
          })
          .eq("id", formId);

        if (error) throw error;

        setModalFormOuvert(false);
        await chargerDonnees();

        // Ouvre automatiquement l'aperçu PDF du PV qu'on vient de modifier
        setPvs((pvsActuels) => {
          const pvMisAJour = pvsActuels.find((p) => p.id === formId);
          if (pvMisAJour) {
            setPvSelectionne(pvMisAJour);
            setModalPdfOuvert(true);
          }
          return pvsActuels;
        });

        setSauvegardeEnCours(false);
        return;
      } else {
        // Création
        const numero = await prochainNumero("pv_receptions", "PVR");
        const { data: nouveauPv, error } = await supabase.from("pv_receptions").insert(({
          numero,
          chantier_id: formChantierId || null,
          client_id: formClientId || null,
          date_reception: formDateReception,
          statut: formStatut,
          type_travaux: formTypeTravaux,
          adresse_chantier: formAdresseChantier,
          materiaux_utilises: formMateriauxUtilises,
          zones_metres: formZonesMetres,
          photos: formPhotos,
          notice_entretien: formNoticeEntretien,
          reserves: formReserves,
          observations: formObservations,
          checklist_repli: formChecklistRepli,
          signature_client: formSignClient,
          signataire_client_nom: formSignClientNom,
          signature_entreprise: formSignEntreprise,
          signataire_entreprise_nom: formSignEntrepriseNom,
        } as Omit<TablesInsert<"pv_receptions">, "entreprise_id">) as TablesInsert<"pv_receptions">).select().single();

        if (error) throw error;

        setModalFormOuvert(false);
        await chargerDonnees();

        // Ouvre automatiquement l'aperçu PDF du PV qu'on vient de créer
        if (nouveauPv) {
          setPvs((pvsActuels) => {
            const pvCree = pvsActuels.find((p) => p.id === nouveauPv.id);
            if (pvCree) {
              setPvSelectionne(pvCree);
              setModalPdfOuvert(true);
            }
            return pvsActuels;
          });
        }
      }
    } catch (err: unknown) {
      const erreur = err as { code?: unknown; message?: unknown };
      if (
        erreur.code === "42P01" ||
        String(erreur.message ?? "").includes("pv_receptions") ||
        String(erreur.message ?? "").includes("relation")
      ) {
        alert(
          "⚠️ La table 'pv_receptions' n'existe pas encore dans votre base Supabase.\n\nVeuillez exécuter le script SQL dans votre console Supabase (SQL Editor) pour activer l'enregistrement des PV."
        );
      } else {
        alert(`Erreur lors de l'enregistrement : ${erreur.message ?? err}`);
      }
    } finally {
      setSauvegardeEnCours(false);
    }
  }

  // Suppression d'un PV
  async function handleSupprimerPV(id: string, numero: string) {
    if (!confirm(`Confirmer la suppression du Procès-Verbal ${numero} ?`)) return;
    const { error } = await supabase.from("pv_receptions").delete().eq("id", id);
    if (!error) {
      setPvs(pvs.filter((p) => p.id !== id));
    }
  }

  // Gestion de la levée des réserves
  async function toggleLeverReserve(pv: PVRow, reserveId: string) {
    const ajourdhui = new Date().toISOString().slice(0, 10);
    const updatedReserves = pv.reserves.map((r) => {
      if (r.id === reserveId) {
        const nouvelleValeur = !r.levee;
        return {
          ...r,
          levee: nouvelleValeur,
          date_levee: nouvelleValeur ? ajourdhui : undefined,
        };
      }
      return r;
    });

    const toutesLevees = updatedReserves.every((r) => r.levee);
    const nouveauStatut: StatutPV = toutesLevees ? "reserves_levees" : "avec_reserves";

    const { error } = await supabase
      .from("pv_receptions")
      .update({
        reserves: updatedReserves,
        statut: nouveauStatut,
      })
      .eq("id", pv.id);

    if (!error) {
      const updatedPV = { ...pv, reserves: updatedReserves, statut: nouveauStatut };
      setPvs(pvs.map((p) => (p.id === pv.id ? updatedPV : p)));
      if (pvSelectionne?.id === pv.id) setPvSelectionne(updatedPV);
    }
  }

  // Redirection vers Facture de Solde
  function handleCreerFactureSolde(pv: PVRow) {
    const chNom = pv.chantiers?.nom || "Chantier";
    router.push(
      `/bureau/factures?type=solde&clientId=${pv.client_id || ""}&chantierId=${
        pv.chantier_id || ""
      }&pvNumero=${encodeURIComponent(pv.numero)}&objet=${encodeURIComponent(
        `Facture de solde (100% réceptionné - ${pv.numero}) - ${chNom}`
      )}`
    );
  }

  // Filtrage des PV (Statut + Métier + Recherche)
  const pvsFiltres = pvs.filter((pv) => {
    const metierPv = normaliserMetierFinChantier(
      pv.metier || pv.chantiers?.metier || infererMetierDepuisTypeTravaux(pv.type_travaux)
    );
    if (filtreMetier !== "tous" && metierPv !== filtreMetier) return false;
    if (filtre === "sans_reserve" && pv.statut !== "sans_reserve") return false;
    if (filtre === "avec_reserves" && pv.statut !== "avec_reserves") return false;
    if (filtre === "reserves_levees" && pv.statut !== "reserves_levees") return false;

    if (recherche.trim()) {
      const q = recherche.toLowerCase();
      const matchNum = pv.numero.toLowerCase().includes(q);
      const matchCh = pv.chantiers?.nom?.toLowerCase().includes(q);
      const matchCl = pv.clients?.nom?.toLowerCase().includes(q);
      return matchNum || matchCh || matchCl;
    }
    return true;
  });

  // KPIs
  const totalPV = pvs.length;
  const nbSansReserve = pvs.filter((p) => p.statut === "sans_reserve").length;
  const nbAvecReserves = pvs.filter((p) => p.statut === "avec_reserves").length;
  const nbReservesLevees = pvs.filter((p) => p.statut === "reserves_levees").length;

  return (
    <div className="-mt-4 -mb-12 -mx-4 sm:mx-0 min-h-screen bg-[#09090b] text-[#F5EFEA] px-4 py-6 sm:py-8">
      <div className="mx-auto w-full max-w-6xl space-y-6 pb-24">
        {/* En-tête blanc épuré + Terracotta #B85B2B */}
        <section className="rounded-2xl sm:rounded-3xl border border-[#27272a] bg-[#18181b] p-5 sm:p-7 shadow-[0_10px_30px_rgba(0,0,0,0.04)]">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-xs font-bold uppercase tracking-[2.5px] text-[#D96B27]">
                BNA Pilotage BTP · Multi-Métiers
              </p>
              <h1 className="mt-1 text-xl sm:text-2xl md:text-3xl font-bold text-[#F5EFEA]">
                Fin de chantier &amp; Réceptions
              </h1>
              <p className="mt-1 text-xs sm:text-sm text-[#a1a1aa]">
                Procès-verbaux de réception (Art. 1792-6), métrés multi-métiers, notices d&apos;entretien et retenues de garantie 5 %.
              </p>
            </div>

            <button
              onClick={() => ouvrirNouveauPV()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#D96B27] hover:bg-[#E07A38] px-5 py-3 text-xs sm:text-sm font-bold text-white shadow-sm transition-all"
            >
              <span>+</span> Nouveau PV de Réception
            </button>
          </div>

          {/* Sélecteur de vue : PVs vs Retenues de garantie */}
          <div className="mt-5 flex border-b border-[#27272a] gap-6 text-xs font-bold">
            <button
              onClick={() => setVueOnglet("pvs")}
              className={`pb-3 transition-colors border-b-2 ${
                vueOnglet === "pvs"
                  ? "border-[#D96B27] text-[#D96B27]"
                  : "border-transparent text-[#a1a1aa] hover:text-[#F5EFEA]"
              }`}
            >
              📋 Procès-Verbaux de Réception ({totalPV})
            </button>
            <button
              onClick={() => setVueOnglet("retenues")}
              className={`pb-3 transition-colors border-b-2 flex items-center gap-2 ${
                vueOnglet === "retenues"
                  ? "border-[#D96B27] text-[#D96B27]"
                  : "border-transparent text-[#a1a1aa] hover:text-[#F5EFEA]"
              }`}
            >
              <span>💰 Retenues de Garantie 5 % &amp; Réserves</span>
              {nbReservesLevees > 0 && (
                <span className="rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] px-2 py-0.5 border border-emerald-200">
                  Déblocable
                </span>
              )}
            </button>
          </div>
        </section>

      {vueOnglet === "retenues" ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#27272a] bg-[#18181b] flex flex-wrap items-center justify-between gap-3 p-4 shadow-xs">
            <div>
              <p className="text-xs font-bold text-[#F5EFEA]">Chantier concerné :</p>
              <p className="text-[11px] text-[#a1a1aa]">Consulter le compte séquestre de retenue de garantie et les réserves</p>
            </div>
            <select
              value={chantierRetenueId || chantiers[0]?.id || ""}
              onChange={(e) => setChantierRetenueId(e.target.value)}
              className="rounded-xl border border-[#3f3f46] bg-[#27272a] px-3.5 py-2 text-xs text-[#F5EFEA] focus:border-[#D96B27] focus:outline-none min-w-[260px]"
            >
              {chantiers.map((c) => (
                <option key={c.id} value={c.id}>
                  [{(c.metier || "bardage").toUpperCase()}] {c.nom || "Chantier sans nom"}
                </option>
              ))}
            </select>
          </div>

          {(chantierRetenueId || chantiers[0]?.id) && (
            <RetenueGarantieChantier
              chantierId={chantierRetenueId || chantiers[0]?.id || ""}
              chantierNom={chantiers.find((c) => c.id === (chantierRetenueId || chantiers[0]?.id))?.nom || undefined}
              onUpdate={() => chargerDonnees()}
            />
          )}
        </div>
      ) : (
        <>
          {/* KPI Cards blanches */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-[#27272a] bg-[#18181b] p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#a1a1aa]">Total PV Émis</p>
          <p className="mt-0.5 text-2xl font-black text-[#F5EFEA] font-mono">{totalPV}</p>
          <p className="text-[11px] text-[#a1a1aa]">Chantiers clôturés</p>
        </div>

        <div className="rounded-2xl border border-[#27272a] bg-[#18181b] p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#a1a1aa]">Sans Réserve</p>
          <p className="mt-0.5 text-2xl font-black text-emerald-300 font-mono">{nbSansReserve}</p>
          <p className="text-[11px] text-[#a1a1aa]">GPA &amp; Décennale actives</p>
        </div>

        <div className="rounded-2xl border border-[#27272a] bg-[#18181b] p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#a1a1aa]">Avec Réserves</p>
          <p className="mt-0.5 text-2xl font-black text-amber-600 font-mono">{nbAvecReserves}</p>
          <p className="text-[11px] text-[#a1a1aa]">En cours de levée</p>
        </div>

        <div className="rounded-2xl border border-[#D96B27]/30 bg-[#18181b] p-4 shadow-xs">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#D96B27]">Réserves Levées</p>
          <p className="mt-0.5 text-2xl font-black text-[#D96B27] font-mono">{nbReservesLevees}</p>
          <p className="text-[11px] text-[#a1a1aa]">Solde déblocable</p>
        </div>
      </div>

      {/* Barre de Filtres Métiers + Statut + Recherche */}
      <div className="rounded-2xl border border-[#27272a] bg-[#18181b] p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#3f3f46] bg-[#27272a] p-1">
            {(
              [
                { id: "tous", label: "Tous métiers" },
                { id: "bardage", label: "Bardage" },
                { id: "terrasse", label: "Terrasse" },
                { id: "cloture", label: "Clôture" },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setFiltreMetier(m.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                  filtreMetier === m.id
                    ? "bg-[#18181b] text-[#D96B27] shadow-xs"
                    : "text-[#a1a1aa] hover:text-[#F5EFEA]"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="w-full sm:w-72">
            <input
              type="text"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
              placeholder="Rechercher par n°, chantier, client…"
              className="w-full rounded-xl border border-[#3f3f46] bg-[#27272a] px-3.5 py-2 text-xs text-[#F5EFEA] placeholder:text-[#a1a1aa] focus:border-[#D96B27] focus:bg-[#18181b] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setFiltre("tous")}
            className={`text-xs whitespace-nowrap transition-all ${
              filtre === "tous"
                ? "bg-[#D96B27] text-white font-bold rounded-full px-4 py-1.5 shadow-xs"
                : "bg-[#27272a] text-[#a1a1aa] hover:text-[#F5EFEA] rounded-full px-4 py-1.5 border border-[#3f3f46]"
            }`}
          >
            Tous ({pvs.length})
          </button>
          <button
            onClick={() => setFiltre("sans_reserve")}
            className={`text-xs whitespace-nowrap transition-all ${
              filtre === "sans_reserve"
                ? "bg-[#D96B27] text-white font-bold rounded-full px-4 py-1.5 shadow-xs"
                : "bg-[#27272a] text-[#a1a1aa] hover:text-[#F5EFEA] rounded-full px-4 py-1.5 border border-[#3f3f46]"
            }`}
          >
            Sans réserve ({nbSansReserve})
          </button>
          <button
            onClick={() => setFiltre("avec_reserves")}
            className={`text-xs whitespace-nowrap transition-all ${
              filtre === "avec_reserves"
                ? "bg-[#D96B27] text-white font-bold rounded-full px-4 py-1.5 shadow-xs"
                : "bg-[#27272a] text-[#a1a1aa] hover:text-[#F5EFEA] rounded-full px-4 py-1.5 border border-[#3f3f46]"
            }`}
          >
            Avec réserves ({nbAvecReserves})
          </button>
          <button
            onClick={() => setFiltre("reserves_levees")}
            className={`text-xs whitespace-nowrap transition-all ${
              filtre === "reserves_levees"
                ? "bg-[#D96B27] text-white font-bold rounded-full px-4 py-1.5 shadow-xs"
                : "bg-[#27272a] text-[#a1a1aa] hover:text-[#F5EFEA] rounded-full px-4 py-1.5 border border-[#3f3f46]"
            }`}
          >
            Réserves levées ({nbReservesLevees})
          </button>
        </div>
      </div>

      {/* Liste des PV en Cartes blanches */}
      {loading ? (
        <div className="rounded-2xl border border-[#27272a] bg-[#18181b] p-12 text-center text-xs text-[#a1a1aa]">
          Chargement des procès-verbaux…
        </div>
      ) : pvsFiltres.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#DCDCDC] bg-[#18181b] p-12 text-center space-y-3">
          <p className="text-sm font-medium text-[#a1a1aa]">Aucun procès-verbal de réception pour ce filtre.</p>
          <button
            onClick={() => ouvrirNouveauPV()}
            className="rounded-xl bg-[#D96B27] px-4 py-2 text-xs font-bold text-white hover:bg-[#E07A38]"
          >
            + Rédiger un premier PV de réception
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {pvsFiltres.map((pv) => {
            const nbRes = pv.reserves.length;
            const nbLevees = pv.reserves.filter((r) => r.levee).length;
            const metierPv = normaliserMetierFinChantier(
              pv.metier || pv.chantiers?.metier || infererMetierDepuisTypeTravaux(pv.type_travaux)
            );
            const totalMetre = (pv.zones_metres || []).reduce(
              (s, z) => s + (z.surfaceNette || 0),
              0
            );
            const uniteMetre = metierPv === "cloture" ? "ml" : "m²";
            const nbPhotos = (pv.photos || []).length;

            return (
              <div
                key={pv.id}
                className="flex flex-col justify-between rounded-2xl border border-[#27272a] bg-[#18181b] p-5 shadow-xs transition-all hover:border-[#D96B27]/60"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${BADGE_METIER_FIN[metierPv]}`}
                        >
                          {metierPv}
                        </span>
                        <span className="font-mono text-xs font-bold text-[#F5EFEA]">{pv.numero}</span>
                        <span className="text-xs text-[#a1a1aa]">· {new Date(pv.date_reception).toLocaleDateString("fr-FR")}</span>
                      </div>
                      <h2 className="text-base font-bold text-[#F5EFEA] mt-1">{pv.chantiers?.nom || "Chantier"}</h2>
                      <p className="text-xs text-[#a1a1aa]">{pv.clients?.nom || "Client direct"}</p>
                    </div>

                    <span
                      className={`rounded-full px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider ${
                        pv.statut === "sans_reserve"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-200"
                          : pv.statut === "reserves_levees"
                          ? "bg-emerald-500/15 text-emerald-300 border border-emerald-200"
                          : pv.statut === "refuse"
                          ? "bg-red-500/15 text-red-300 border border-red-200"
                          : "bg-amber-500/15 text-amber-300 border border-amber-200"
                      }`}
                    >
                      {pv.statut === "sans_reserve"
                        ? "✓ Sans Réserve"
                        : pv.statut === "reserves_levees"
                        ? "✓ Réserves Levées"
                        : pv.statut === "refuse"
                        ? "✕ Refusé"
                        : `⚠️ ${nbRes - nbLevees} Réserve(s)`}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-[#27272a] p-2.5 border border-[#3f3f46] text-center">
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-[#a1a1aa]">
                        {metierPv === "cloture" ? "Linéaire" : "Surface"}
                      </p>
                      <p className="text-xs font-bold text-[#F5EFEA] mt-0.5">
                        {totalMetre > 0 ? `${totalMetre.toFixed(1)} ${uniteMetre}` : "—"}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-[#a1a1aa]">Réserves</p>
                      <p className="text-xs font-bold text-[#F5EFEA] mt-0.5">
                        {nbRes === 0 ? "0" : `${nbLevees}/${nbRes}`}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-[#a1a1aa]">Photos</p>
                      <p className="text-xs font-bold text-[#F5EFEA] mt-0.5">
                        {nbPhotos > 0 ? `📷 ${nbPhotos}` : "0"}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#27272a] pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => {
                        setPvSelectionne(pv);
                        setModalPdfOuvert(true);
                      }}
                      className="rounded-xl border border-[#3f3f46] bg-[#27272a] px-3 py-1.5 text-xs font-semibold text-[#F5EFEA] hover:border-[#D96B27] flex items-center gap-1"
                    >
                      📄 PDF
                    </button>

                    <button
                      onClick={() => handleCreerFactureSolde(pv)}
                      className="rounded-xl border border-[#3f3f46] bg-[#27272a] px-3 py-1.5 text-xs font-semibold text-[#F5EFEA] hover:border-[#D96B27] flex items-center gap-1"
                    >
                      🧾 Solde
                    </button>

                    {nbRes > 0 && (
                      <button
                        onClick={() => {
                          setPvSelectionne(pv);
                          setModalReservesOuvert(true);
                        }}
                        className="rounded-xl border border-[#3f3f46] bg-[#27272a] px-2.5 py-1.5 text-xs font-semibold text-[#F5EFEA]"
                      >
                        🔧 Réserves
                      </button>
                    )}

                    {pv.chantier_id && (
                      <button
                        onClick={() =>
                          setModalRetenueChantier({
                            id: pv.chantier_id as string,
                            nom: pv.chantiers?.nom || "Chantier",
                          })
                        }
                        className="rounded-xl border border-[#D96B27]/30 bg-[#D96B27]/10 px-2.5 py-1.5 text-xs font-semibold text-[#D96B27] hover:bg-[#D96B27]/20 flex items-center gap-1"
                        title="Consulter et libérer la retenue de garantie 5 %"
                      >
                        💰 Retenue 5%
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => ouvrirEditionPV(pv)}
                      className="rounded-xl border border-[#3f3f46] bg-[#27272a] p-1.5 text-xs text-[#a1a1aa] hover:text-[#F5EFEA]"
                      aria-label="Modifier le PV"
                      title="Modifier le PV"
                    >
                      ✏️
                    </button>

                    <button
                      onClick={() => handleSupprimerPV(pv.id, pv.numero)}
                      className="text-xs text-[#a1a1aa] hover:text-red-600 p-1.5 transition-colors"
                      aria-label="Supprimer le PV"
                      title="Supprimer le PV"
                    >
                      🗑️
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* FAB (+) */}
      <FloatingActionButton
        onClick={() => ouvrirNouveauPV()}
        aria-label="Créer un PV de réception"
      >
        <span className="text-2xl font-bold leading-none">+</span>
      </FloatingActionButton>

      {/* Modal Dédié Retenue de Garantie pour un chantier */}
      {modalRetenueChantier && (
        <div
          className="fixed inset-0 z-[215] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setModalRetenueChantier(null)}
        >
          <Surface
            radius="2xl"
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-2xl p-6 space-y-4 animate-in fade-in"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#27272a] pb-3">
              <h3 className="text-sm font-bold text-white">
                Compte Retenue de Garantie &amp; Réserves — {modalRetenueChantier.nom}
              </h3>
              <button
                type="button"
                onClick={() => setModalRetenueChantier(null)}
                className="text-gray-400 hover:text-white"
              >
                ✕
              </button>
            </div>
            <RetenueGarantieChantier
              chantierId={modalRetenueChantier.id}
              chantierNom={modalRetenueChantier.nom}
              onUpdate={() => chargerDonnees()}
            />
          </Surface>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL : CRÉATION & ÉDITION D'UN PV DE RÉCEPTION ENRICHI */}
      {/* ============================================================ */}
      {modalFormOuvert && (
        <div className="fixed inset-0 z-[210] pt-48 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-4xl rounded-t-3xl sm:rounded-2xl border border-[#27272a] bg-[#18181b] p-6 shadow-2xl space-y-5 max-h-[85vh] sm:max-h-[90dvh] overflow-y-auto animate-in fade-in">
            <div className="flex items-center justify-between border-b border-[#27272a] pb-3">
              <div>
                <h2 className="text-base font-bold text-white">
                  {formId ? "Modifier le Procès-Verbal de Réception" : "Nouveau Procès-Verbal de Réception de Chantier"}
                </h2>
                <p className="text-xs text-gray-400">
                  Article 1792-6 du Code Civil · Surfaces, Réserves, Notice d&apos;Entretien &amp; Annexes Photos
                </p>
              </div>
              <button
                onClick={() => setModalFormOuvert(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-[#18181b] hover:text-white"
                aria-label="Fermer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSauvegarderPV} className="space-y-5 pb-20 sm:pb-6">
              {/* SECTION 1 : CHANTIER & CLIENT */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="chp-chantier-concerne" className="text-xs font-semibold text-gray-300">Chantier concerné <span aria-hidden="true">*</span></label>
                  <select id="chp-chantier-concerne"
                    value={formChantierId}
                    onChange={(e) => handleChantierChange(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-slate-600 bg-transparent px-3 py-2 text-xs text-white"
                  >
                    <option value="">— Sélectionner un chantier —</option>
                    {chantiers.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.nom || "Chantier sans nom"} ({ch.clients?.nom || "Client inconnu"})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="chp-date-de-reception" className="text-xs font-semibold text-gray-300">Date de réception <span aria-hidden="true">*</span></label>
                  <input id="chp-date-de-reception"
                    type="date"
                    value={formDateReception}
                    onChange={(e) => setFormDateReception(e.target.value)}
                    required
                    className="mt-1 w-full rounded-lg border border-slate-600 bg-transparent px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              {/* SECTION 2 : ADRESSE & MATÉRIAUX */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="chp-adresse-d-execution-du-chantier" className="text-xs font-semibold text-gray-300">Adresse d&apos;exécution du chantier</label>
                  <input id="chp-adresse-d-execution-du-chantier"
                    type="text"
                    value={formAdresseChantier}
                    onChange={(e) => setFormAdresseChantier(e.target.value)}
                    placeholder="Ex. 12 rue des Pins, 33000 Bordeaux"
                    className="mt-1 w-full rounded-lg border border-slate-600 bg-transparent px-3 py-2 text-xs text-white"
                  />
                </div>

                <div>
                  <label htmlFor="chp-materiaux-systemes-poses" className="text-xs font-semibold text-gray-300">Matériaux &amp; Systèmes posés</label>
                  <input id="chp-materiaux-systemes-poses"
                    type="text"
                    value={formMateriauxUtilises}
                    onChange={(e) => setFormMateriauxUtilises(e.target.value)}
                    placeholder="Ex. Panneaux Trespa HPL 8mm / Équerres Isolco 140mm / Laine de roche 120mm"
                    className="mt-1 w-full rounded-lg border border-slate-600 bg-transparent px-3 py-2 text-xs text-white"
                  />
                </div>
              </div>

              {/* SECTION 3 : PRONONCIATION DE LA RÉCEPTION */}
              <div className="rounded-xl border border-[#27272a] bg-transparent p-3.5 space-y-2">
                <label id="grp-type-de-reception-prononcee" className="text-xs font-bold uppercase tracking-wide text-gray-300">
                  Type de Réception prononcée
                </label>
                <div role="group" aria-labelledby="grp-type-de-reception-prononcee" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => setFormStatut("sans_reserve")}
                    className={`rounded-lg border p-2.5 text-left text-xs transition-colors ${
                      formStatut === "sans_reserve"
                        ? "border-[#27272a] bg-white/5 text-gray-400"
                        : "border-[#27272a] bg-transparent text-gray-400"
                    }`}
                  >
                    <p className="font-bold">✓ Sans Réserve</p>
                    <p className="text-2xs text-gray-400 mt-0.5">Ouvrage 100% conforme</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormStatut("avec_reserves")}
                    className={`rounded-lg border p-2.5 text-left text-xs transition-colors ${
                      formStatut === "avec_reserves"
                        ? "border-[#27272a] bg-white/5 text-gray-400"
                        : "border-[#27272a] bg-transparent text-gray-400"
                    }`}
                  >
                    <p className="font-bold">⚠️ Avec Réserves</p>
                    <p className="text-2xs text-gray-400 mt-0.5">Retouches consignées</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormStatut("reserves_levees")}
                    className={`rounded-lg border p-2.5 text-left text-xs transition-colors ${
                      formStatut === "reserves_levees"
                        ? "border-red-600 bg-sky-950/40 text-gray-400"
                        : "border-[#27272a] bg-transparent text-gray-400"
                    }`}
                  >
                    <p className="font-bold">✓ Réserves Levées</p>
                    <p className="text-2xs text-gray-400 mt-0.5">Travaux repris et validés</p>
                  </button>
                </div>
              </div>

              {/* SECTION 4 : TABLEAU DES SURFACES & MÉTRÉS EXÉCUTÉS */}
              <div className="rounded-xl border border-[#27272a] bg-transparent p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-gray-300 flex items-center gap-1.5">
                      <span>📐</span> Métrés &amp; Surfaces Posées ({formZonesMetres.length} zone(s))
                    </p>
                    <p className="text-3xs text-gray-400">
                      Surfaces nettes exécutées et réceptionnées sur ce chantier
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nouvelleZone: ZoneMetre = {
                        id: crypto.randomUUID(),
                        nom: `Zone #${formZonesMetres.length + 1}`,
                        type: "facade",
                        largeur: 10,
                        hauteur_mur: 3,
                        surfaceBrute: 30,
                        surfaceOuvertures: 0,
                        surfaceNette: 30,
                        materiau: formMateriauxUtilises || "Bardage rapporté",
                      };
                      setFormZonesMetres([...formZonesMetres, nouvelleZone]);
                    }}
                    className="rounded bg-[#18181b] px-2.5 py-1 text-xs text-gray-200 hover:bg-[#18181b]"
                  >
                    + Ajouter une zone
                  </button>
                </div>

                {formZonesMetres.length === 0 ? (
                  <p className="text-xs text-gray-500 italic">
                    Aucune zone trouvée pour ce chantier. Cliquez sur « + Ajouter une zone » pour saisir les métrés.
                  </p>
                ) : (
                  <div className="overflow-x-auto rounded-lg border border-[#27272a] bg-transparent">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#27272a] text-gray-400 font-semibold uppercase text-2xs">
                          <th className="p-2">Zone</th>
                          <th className="p-2">Type</th>
                          <th className="p-2">Largeur (m)</th>
                          <th className="p-2">Hauteur (m)</th>
                          <th className="p-2 text-right">Net Posé</th>
                          <th className="p-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800 text-gray-200">
                        {formZonesMetres.map((z, idx) => (
                          <tr key={z.id || idx}>
                            <td className="p-2">
                              <input
                                type="text"
                                value={z.nom}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setFormZonesMetres(
                                    formZonesMetres.map((item, i) =>
                                      i === idx ? { ...item, nom: val } : item
                                    )
                                  );
                                }}
                                className="w-full rounded border border-[#27272a] bg-[#18181b] px-2 py-1 text-xs text-white"
                                aria-label="Zone"
                              />
                            </td>
                            <td className="p-2 capitalize text-gray-400">{z.type}</td>
                            <td className="p-2">
                              <input
                                type="number"
                                step="0.1"
                                value={z.largeur}
                                onChange={(e) => {
                                  const l = Number(e.target.value) || 0;
                                  const net = Math.max(0, l * z.hauteur_mur - (z.surfaceOuvertures || 0));
                                  setFormZonesMetres(
                                    formZonesMetres.map((item, i) =>
                                      i === idx
                                        ? { ...item, largeur: l, surfaceBrute: l * z.hauteur_mur, surfaceNette: net }
                                        : item
                                    )
                                  );
                                }}
                                className="w-16 rounded border border-[#27272a] bg-[#18181b] px-2 py-1 text-xs text-white"
                                aria-label="Largeur (m)"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                type="number"
                                step="0.1"
                                value={z.hauteur_mur}
                                onChange={(e) => {
                                  const h = Number(e.target.value) || 0;
                                  const net = Math.max(0, z.largeur * h - (z.surfaceOuvertures || 0));
                                  setFormZonesMetres(
                                    formZonesMetres.map((item, i) =>
                                      i === idx
                                        ? { ...item, hauteur_mur: h, surfaceBrute: z.largeur * h, surfaceNette: net }
                                        : item
                                    )
                                  );
                                }}
                                className="w-16 rounded border border-[#27272a] bg-[#18181b] px-2 py-1 text-xs text-white"
                                aria-label="Hauteur (m)"
                              />
                            </td>
                            <td className="p-2 text-right font-bold text-gray-400">
                              {z.surfaceNette.toFixed(2)} m²
                            </td>
                            <td className="p-2 text-right">
                              <button
                                type="button"
                                onClick={() =>
                                  setFormZonesMetres(formZonesMetres.filter((_, i) => i !== idx))
                                }
                                className="text-red-400 hover:text-red-300"
                                aria-label="Supprimer la zone"
                              >
                                ✕
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* SECTION 5 : TABLEAU COMPLET DES RÉSERVES */}
              {(formStatut === "avec_reserves" || formReserves.length > 0) && (
                <div className="space-y-3 rounded-xl border border-[#27272a] bg-white/5 p-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-gray-400 uppercase tracking-wide flex items-center gap-1.5">
                        <span>📝</span> Tableau des Réserves Constatées ({formReserves.length})
                      </p>
                      <p className="text-3xs text-gray-400">
                        Désignation, emplacement précis et date limite convenue de levée
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={ajouterReserve}
                      className="rounded bg-red-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-600"
                    >
                      + Ajouter une réserve
                    </button>
                  </div>

                  {formReserves.length === 0 ? (
                    <p className="text-xs text-gray-400 italic">
                      Aucune réserve ajoutée. Cliquez sur « + Ajouter une réserve » pour consigner une retouche.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {formReserves.map((r, index) => (
                        <div
                          key={r.id}
                          className="grid grid-cols-1 gap-2 rounded-lg border border-[#27272a] bg-transparent p-2.5 sm:grid-cols-12 items-center"
                        >
                          <div className="sm:col-span-5">
                            <input
                              type="text"
                              value={r.designation}
                              onChange={(e) => updateReserve(r.id, { designation: e.target.value })}
                              placeholder={`Réserve #${index + 1} (ex: Retouche joint d'angle)`}
                              required
                              className="w-full rounded border border-[#27272a] bg-[#18181b] px-2 py-1 text-xs text-white"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <input
                              type="text"
                              value={r.localisation}
                              onChange={(e) => updateReserve(r.id, { localisation: e.target.value })}
                              placeholder="Emplacement (ex: Façade Sud - Angle haut)"
                              className="w-full rounded border border-[#27272a] bg-[#18181b] px-2 py-1 text-xs text-white"
                            />
                          </div>
                          <div className="sm:col-span-3">
                            <input
                              type="date"
                              value={r.date_limite}
                              onChange={(e) => updateReserve(r.id, { date_limite: e.target.value })}
                              className="w-full rounded border border-[#27272a] bg-[#18181b] px-2 py-1 text-xs text-white"
                              aria-label="Date limite"
                            />
                          </div>
                          <div className="sm:col-span-1 text-right">
                            <button
                              type="button"
                              onClick={() => supprimerReserve(r.id)}
                              className="text-red-400 hover:text-red-300 text-xs"
                              aria-label="Supprimer la réserve"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* SECTION 6 : NOTICE, FICHES TECHNIQUES & ENTRETIEN */}
              <div className="rounded-xl border border-[#27272a] bg-transparent p-3.5 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wide text-gray-300 flex items-center gap-1.5">
                  <span>📚</span> Notice, Fiches Techniques &amp; Entretien
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <label className="flex items-center gap-2 text-gray-300 bg-[#18181b]/80 p-2.5 rounded-lg border border-[#27272a] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formNoticeEntretien.remise_fiches_techniques}
                      onChange={(e) =>
                        setFormNoticeEntretien({
                          ...formNoticeEntretien,
                          remise_fiches_techniques: e.target.checked,
                        })
                      }
                    />
                    <span>Fiches techniques fabricants remises</span>
                  </label>

                  <label className="flex items-center gap-2 text-gray-300 bg-[#18181b]/80 p-2.5 rounded-lg border border-[#27272a] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formNoticeEntretien.remise_guide_entretien}
                      onChange={(e) =>
                        setFormNoticeEntretien({
                          ...formNoticeEntretien,
                          remise_guide_entretien: e.target.checked,
                        })
                      }
                    />
                    <span>Guide d&apos;entretien remis</span>
                  </label>

                  <label className="flex items-center gap-2 text-gray-300 bg-[#18181b]/80 p-2.5 rounded-lg border border-[#27272a] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formNoticeEntretien.remise_attestation_decennale}
                      onChange={(e) =>
                        setFormNoticeEntretien({
                          ...formNoticeEntretien,
                          remise_attestation_decennale: e.target.checked,
                        })
                      }
                    />
                    <span>Attestation décennale remise</span>
                  </label>
                </div>
              </div>

              {/* SECTION 7 : ANNEXES PHOTOS (2 À 4 CLICHÉS) */}
              <div className="rounded-xl border border-[#27272a] bg-transparent p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-gray-300 flex items-center gap-1.5">
                      <span>📷</span> Annexes Photographiques ({formPhotos.length}/4 clichés)
                    </p>
                    <p className="text-3xs text-gray-400">
                      Photos contradictoires de l&apos;ouvrage achevé pour l&apos;annexe au PV
                    </p>
                  </div>

                  {formPhotos.length < 4 && (
                    <div>
                      <input
                        type="file"
                        accept="image/*"
                        ref={fileInputRef}
                        onChange={handlePhotoUpload}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-600"
                      >
                        <span>📷</span> + Ajouter une photo
                      </button>
                    </div>
                  )}
                </div>

                {formPhotos.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#27272a] p-4 text-center text-xs text-gray-500">
                    Aucune photo ajoutée. Vous pouvez joindre 2 à 4 photos de l&apos;ouvrage fini (façades, angles, finitions).
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {formPhotos.map((p, idx) => (
                      <div
                        key={p.id || idx}
                        className="relative rounded-lg border border-[#27272a] bg-[#18181b] p-2 space-y-1.5"
                      >
                        <div className="aspect-[4/3] w-full overflow-hidden rounded bg-transparent">
                          <Image src={p.url} alt="Aperçu" className="h-full w-full object-cover"  width={100} height={100} />
                        </div>
                        <input
                          type="text"
                          value={p.titre || ""}
                          onChange={(e) => modifierTitrePhoto(p.id, e.target.value)}
                          placeholder="Légende photo"
                          className="w-full rounded border border-[#27272a] bg-transparent px-1.5 py-1 text-3xs text-white"
                        />
                        <button
                          type="button"
                          onClick={() => supprimerPhoto(p.id)}
                          className="absolute -top-1.5 -right-1.5 rounded-full bg-red-600 p-1 text-white shadow hover:bg-red-900/200 text-2xs"
                          aria-label="Supprimer la photo"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* SECTION 8 : CHECKLIST REPLI DE CHANTIER */}
              <div className="rounded-xl border border-[#27272a] bg-transparent p-3.5 space-y-2">
                <p className="text-xs font-bold uppercase tracking-wide text-gray-300">
                  🧹 Checklist Propreté &amp; Repli du Chantier
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
                  <label className="flex items-center gap-2 text-gray-300">
                    <input
                      type="checkbox"
                      checked={formChecklistRepli.nettoyage}
                      onChange={(e) =>
                        setFormChecklistRepli({ ...formChecklistRepli, nettoyage: e.target.checked })
                      }
                    />
                    Nettoyage du site
                  </label>
                  <label className="flex items-center gap-2 text-gray-300">
                    <input
                      type="checkbox"
                      checked={formChecklistRepli.dechets_evacues}
                      onChange={(e) =>
                        setFormChecklistRepli({ ...formChecklistRepli, dechets_evacues: e.target.checked })
                      }
                    />
                    Déchets évacués
                  </label>
                  <label className="flex items-center gap-2 text-gray-300">
                    <input
                      type="checkbox"
                      checked={formChecklistRepli.echafaudage_demonte}
                      onChange={(e) =>
                        setFormChecklistRepli({ ...formChecklistRepli, echafaudage_demonte: e.target.checked })
                      }
                    />
                    Échafaudage démonté
                  </label>
                  <label className="flex items-center gap-2 text-gray-300">
                    <input
                      type="checkbox"
                      checked={formChecklistRepli.fiches_techniques_remises}
                      onChange={(e) =>
                        setFormChecklistRepli({ ...formChecklistRepli, fiches_techniques_remises: e.target.checked })
                      }
                    />
                    Fiches techniques
                  </label>
                </div>
              </div>

              {/* SECTION 9 : OBSERVATIONS */}
              <div>
                <label htmlFor="chp-observations-particulieres" className="text-xs font-semibold text-gray-300">Observations Particulières</label>
                <textarea id="chp-observations-particulieres"
                  value={formObservations}
                  onChange={(e) => setFormObservations(e.target.value)}
                  rows={2}
                  placeholder="Observations éventuelles sur le déroulement ou les accès..."
                  className="mt-1 w-full rounded-lg border border-slate-600 bg-transparent p-2.5 text-xs text-white"
                />
              </div>

              {/* SECTION 10 : SIGNATURES TACTILES */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2 border-t border-[#27272a]">
                <div className="space-y-2">
                  <SignaturePad
                    label="Signature Client / Maître d'Ouvrage"
                    signerName={formSignClientNom}
                    value={formSignClient}
                    onChange={setFormSignClient}
                  />
                  <input
                    type="text"
                    value={formSignClientNom}
                    onChange={(e) => setFormSignClientNom(e.target.value)}
                    placeholder="Nom du signataire client"
                    className="w-full rounded border border-[#27272a] bg-transparent px-2 py-1.5 text-xs text-white"
                  />
                </div>

                <div className="space-y-2">
                  <SignaturePad
                    label="Signature BNA / Entreprise"
                    signerName={formSignEntrepriseNom}
                    value={formSignEntreprise}
                    onChange={setFormSignEntreprise}
                  />
                  <input
                    type="text"
                    value={formSignEntrepriseNom}
                    onChange={(e) => setFormSignEntrepriseNom(e.target.value)}
                    placeholder="Nom du chef de chantier"
                    className="w-full rounded border border-[#27272a] bg-transparent px-2 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              {/* BOUTONS D'ACTION */}
              <div className="sticky bottom-0 z-10 -mx-6 -mb-6 bg-[#18181b] px-6 py-3 border-t border-[#27272a] flex items-center justify-end gap-3 shadow-lg">
                <button
                  type="button"
                  onClick={() => setModalFormOuvert(false)}
                  className="rounded-xl border border-slate-600 bg-[#18181b] px-4 py-2.5 text-xs font-semibold text-gray-300 hover:bg-[#18181b]"
                >
                  Annuler
                </button>

                <button
                  type="submit"
                  disabled={sauvegardeEnCours}
                  className="rounded-xl bg-red-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-red-700 disabled:opacity-50 shadow-md"
                >
                  {sauvegardeEnCours ? "Enregistrement..." : formId ? "Mettre à jour le PV" : "Créer le PV de Réception"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL : GESTION DE LA LEVÉE DES RÉSERVES */}
      {/* ============================================================ */}
      {modalReservesOuvert && pvSelectionne && (
        <div className="fixed inset-0 z-[210] pt-48 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-4 backdrop-blur-sm">
          <div className="relative w-full max-w-xl rounded-t-3xl sm:rounded-2xl border border-[#27272a] bg-[#18181b] p-6 pb-20 sm:pb-6 shadow-2xl space-y-4 max-h-[85vh] sm:max-h-[90dvh] overflow-y-auto animate-in fade-in">
            <div className="flex items-center justify-between border-b border-[#27272a] pb-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Gestion des Réserves · {pvSelectionne.numero}
                </h3>
                <p className="text-xs text-gray-400">
                  {pvSelectionne.chantiers?.nom} ({pvSelectionne.clients?.nom})
                </p>
              </div>
              <button
                onClick={() => setModalReservesOuvert(false)}
                className="rounded-lg p-1.5 text-gray-400 hover:bg-[#18181b] hover:text-white"
                aria-label="Fermer"
              >
                ✕
              </button>
            </div>

            <p className="text-xs text-gray-300">
              Cochez les réserves effectuées pour constater leur levée. Dès que toutes les réserves sont levées, le statut passe automatiquement à <strong className="text-gray-300">« Réserves Levées »</strong>.
            </p>

            <div className="space-y-2.5 max-h-72 overflow-y-auto">
              {pvSelectionne.reserves.map((r, idx) => (
                <div
                  key={r.id || idx}
                  onClick={() => toggleLeverReserve(pvSelectionne, r.id)}
                  className={`flex items-center justify-between rounded-xl border p-3 cursor-pointer transition-colors ${
                    r.levee
                      ? "border-[#27272a] bg-white/5 text-gray-400"
                      : "border-[#27272a] bg-transparent text-gray-200 hover:border-[#27272a]"
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <input
                      type="checkbox"
                      checked={r.levee}
                      onChange={() => {}}
                      className="h-4 w-4 rounded border-slate-600 bg-[#18181b] text-red-400"
                      aria-label={`Constater la levée de la réserve ${r.designation}`}
                    />
                    <div>
                      <p className={`text-xs font-semibold ${r.levee ? "line-through text-gray-400" : "text-white"}`}>
                        {r.designation}
                      </p>
                      <p className="text-3xs text-gray-500">
                        {r.localisation} · Échéance : {r.date_limite ? new Date(r.date_limite).toLocaleDateString("fr-FR") : "—"}
                      </p>
                    </div>
                  </div>

                  <span className="text-3xs font-semibold">
                    {r.levee ? (
                      <span className="text-gray-400">
                        ✓ Levée {r.date_levee ? `(${new Date(r.date_levee).toLocaleDateString("fr-FR")})` : ""}
                      </span>
                    ) : (
                      <span className="text-gray-400">À lever</span>
                    )}
                  </span>
                </div>
              ))}
            </div>

            <div className="sticky bottom-0 z-10 -mx-6 -mb-6 bg-[#18181b] px-6 py-3 border-t border-[#27272a] flex items-center justify-between shadow-lg">
              <button
                onClick={() => handleCreerFactureSolde(pvSelectionne)}
                className="text-xs font-semibold text-gray-400 hover:text-gray-400"
              >
                🧾 Facture de Solde →
              </button>

              <button
                onClick={() => setModalReservesOuvert(false)}
                className="rounded-xl border border-slate-600 bg-[#18181b] px-4 py-2 text-xs font-semibold text-gray-300 hover:bg-[#18181b]"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* MODAL : APERÇU ET IMPRESSION DU PV ENRICHI EN PDF */}
      {/* ============================================================ */}
      {modalPdfOuvert && pvSelectionne && (
        <div className="fixed inset-0 z-[210] pt-48 flex items-center justify-center bg-black/80 p-0 sm:p-4 overflow-y-auto">
          <Surface className="relative w-full max-w-4xl p-6 shadow-2xl space-y-4 my-auto max-h-[85vh] sm:max-h-[90dvh] overflow-y-auto" radius="2xl">
            <div className="flex items-center justify-between border-b border-[#27272a] pb-3 print:hidden">
              <div className="flex items-center gap-3">
                <h3 className="text-base font-bold text-white">
                  Procès-Verbal Officiel {pvSelectionne.numero}
                </h3>
                <span
                  className={`rounded-full px-2 py-0.5 text-2xs font-semibold uppercase ${
                    pvSelectionne.statut === "sans_reserve"
                      ? "bg-red-600/20 text-gray-400"
                      : pvSelectionne.statut === "reserves_levees"
                      ? "bg-red-600/20 text-gray-300"
                      : "bg-red-600/20 text-gray-400"
                  }`}
                >
                  {pvSelectionne.statut}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white shadow-lg shadow-red-600/10 hover:bg-red-700 transition-all"
                >
                  <span>🖨️</span> Imprimer / Exporter PDF
                </button>
                <button
                  onClick={() => setModalPdfOuvert(false)}
                  className="rounded-lg p-1.5 text-gray-400 hover:bg-[#18181b] hover:text-white"
                  aria-label="Fermer"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Document PDF rendu */}
            <Surface className="p-2 shadow-2xl print:border-none print:p-0">
              <PVReceptionPDF
                pv={{
                  ...pvSelectionne,
                  metier:
                    pvSelectionne.metier ||
                    pvSelectionne.chantiers?.metier ||
                    infererMetierDepuisTypeTravaux(pvSelectionne.type_travaux),
                }}
                entreprise={DEFAULT_ENTREPRISE}
                client={{
                  nom: pvSelectionne.clients?.nom || "Client",
                  email: pvSelectionne.clients?.email,
                  telephone: pvSelectionne.clients?.telephone,
                  adresse: pvSelectionne.adresse_chantier,
                }}
                chantier={{
                  nom: pvSelectionne.chantiers?.nom ?? null,
                  adresse_chantier: pvSelectionne.adresse_chantier,
                  devis_numero: pvSelectionne.devis?.numero,
                }}
              />
            </Surface>
          </Surface>
        </div>
      )}
      </div>
    </div>
  );
}
