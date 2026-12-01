"use client";

import KpiGrid from "./components/KpiGrid";
import ChantierRentabilite from "./components/ChantierRentabilite";
import RentabiliteMainOeuvreWidget from "./components/RentabiliteMainOeuvreWidget";
import TvaWidget from "./components/TvaWidget";
import TresorerieWidget from "./components/TresorerieWidget";
import UrssafWidget from "./components/UrssafWidget";
import Link from "next/link";
import { Clock, Receipt, TrendingUp, FileText, History, Download, Users } from "lucide-react";
import CaEvolutionChart from "./components/charts/CaEvolutionChart";
import CoutRepartitionChart from "./components/charts/CoutRepartitionChart";
import TresoreriePrevisionChart from "./components/charts/TresoreriePrevisionChart";
import MargeParTypeChart from "./components/charts/MargeParTypeChart";
import RapportMensuelPDF from "./components/exports/RapportMensuelPDF";
import { useState } from "react";
import { genererExportComptaCSV } from "@/lib/csvExport";
import type { MetierFiltre } from "@/lib/metierBadge";

export default function FinanceDashboard() {
  const [printingRapport, setPrintingRapport] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [metierFilter, setMetierFilter] = useState<MetierFiltre>("tous");
  const [selectedMois, setSelectedMois] = useState(
    new Date().toISOString().slice(0, 7)
  );

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      await genererExportComptaCSV(selectedMois);
    } catch (error) {
      console.error("Erreur export CSV:", error);
      alert("Erreur lors de l'export CSV");
    } finally {
      setExportingCsv(false);
    }
  };

  const moisAffiche = new Date(selectedMois + "-01").toLocaleDateString("fr-FR", {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="min-h-screen bg-transparent p-4 lg:p-8 text-white">
      {printingRapport && (
        <div className="hidden print:block">
          <RapportMensuelPDF onReady={() => {
            window.print();
            setPrintingRapport(false);
          }} />
        </div>
      )}
      
      <div className="mx-auto max-w-7xl space-y-8">
        <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="flex flex-col gap-1">
            <h1 className="text-3xl font-bold text-white">
              Finance & Pilotage
            </h1>
            <div className="flex items-center gap-4 mt-2">
              <input
                type="month"
                value={selectedMois}
                onChange={(e) => setSelectedMois(e.target.value)}
                className="rounded-md border border-slate-600 bg-[#18181b] px-3 py-1.5 text-sm font-medium text-gray-200 outline-none focus:border-[#27272a]"
                aria-label="Mois"
              />
              <button
                onClick={() => setPrintingRapport(true)}
                disabled={printingRapport}
                className="flex items-center gap-2 rounded border border-slate-600 px-3 py-1.5 text-xs font-semibold text-gray-300 hover:bg-[#18181b] disabled:opacity-50"
              >
                <FileText className="h-4 w-4" />
                Rapport mensuel
              </button>
              <button
                onClick={handleExportCsv}
                disabled={exportingCsv}
                className="flex items-center gap-2 rounded border border-slate-600 px-3 py-1.5 text-xs font-semibold text-gray-300 hover:bg-[#18181b] disabled:opacity-50"
                title="Export Tableur pour le Comptable"
              >
                <Download className="h-4 w-4" />
                Export CSV
              </button>
            </div>
          </div>
          
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/finance/historique"
              className="flex items-center gap-2 rounded-lg border border-slate-600 px-4 py-2 text-sm font-medium text-gray-300 transition-colors hover:bg-[#18181b]"
              title="Historique & Corrections"
            >
              <History className="h-4 w-4" />
              Historique
            </Link>
            <Link
              href="/finance/saisie/frais-interim"
              className="flex items-center gap-2 rounded-lg border border-slate-600 px-4 py-2 text-sm font-medium text-gray-300 transition-colors hover:bg-[#18181b]"
            >
              <Clock className="h-4 w-4" />
              Frais Intérim
            </Link>
            <Link
              href="/finance/saisie/feuille-heures"
              className="flex items-center gap-2 rounded-lg border border-slate-600 px-4 py-2 text-sm font-medium text-gray-300 transition-colors hover:bg-[#18181b]"
            >
              <Users className="h-4 w-4" />
              Feuille d'heures
            </Link>
            <Link
              href="/finance/saisie/depense"
              className="flex items-center gap-2 rounded-lg border border-red-600 bg-red-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700"
            >
              <Receipt className="h-4 w-4" />
              + Dépense
            </Link>

          </div>
        </header>

        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#27272a] bg-[#18181b] p-3">
          <span className="text-xs font-semibold text-[#a1a1aa]">
            Filtrer la rentabilité par métier :
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { key: "tous", label: "Tous les métiers" },
                { key: "bardage", label: "Bardage" },
                { key: "terrasse", label: "Terrasse" },
                { key: "cloture", label: "Clôture" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setMetierFilter(opt.key)}
                className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors cursor-pointer ${
                  metierFilter === opt.key
                    ? "border-[#D96B27] bg-[#D96B27] text-white"
                    : "border-[#3f3f46] bg-[#27272a] text-[#a1a1aa] hover:text-white"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section>
          <KpiGrid mois={selectedMois} />
        </section>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="lg:col-span-2">
            <ChantierRentabilite metierFilter={metierFilter} />
            <div className="mt-6">
              <RentabiliteMainOeuvreWidget />
            </div>
          </div>
          <div className="flex flex-col gap-6">
            <TvaWidget mois={selectedMois} />
            <TresorerieWidget />
            <UrssafWidget mois={selectedMois} />
          </div>
        </section>

        <section className="mt-8">
          <h2 className="text-lg font-semibold text-white mb-4">Analyses &amp; Tendances</h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <CaEvolutionChart endMois={selectedMois} />
            <CoutRepartitionChart mois={selectedMois} />
            <TresoreriePrevisionChart />
            <MargeParTypeChart metierFilter={metierFilter} />
          </div>
        </section>
      </div>
    </div>
  );
}
