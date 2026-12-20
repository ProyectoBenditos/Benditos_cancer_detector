"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Menu, User } from "lucide-react";

type HeaderProps = {
  userEmail?: string;
  userRole?: string;
  menuId: string;
  menuOpen: boolean;
  onMenuClick: () => void;
  menuButtonRef: React.Ref<HTMLButtonElement>;
};

export function Header({ userEmail = "Usuario", userRole, menuId, menuOpen, onMenuClick, menuButtonRef }: HeaderProps) {
  const pathname = usePathname();
  const section = pathname?.split("/")[2] ?? "";
  const sectionLabels: Record<string, string> = {
    pacientes: "Pacientes",
    upload: "Subir estudio",
    uploads: "Historial de estudios",
    alertas: "Centro de alertas",
    modelo: "Detalles del sistema",
    analyze: "Análisis IA",
    reportes: "Reportes",
    ajustes: "Ajustes",
    admin: "Administración",
    practica: "Práctica",
  };
  const currentSection = sectionLabels[section] ?? "Dashboard general";

  return (
    <header className="flex h-16 w-full items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 backdrop-blur-md sm:px-6 lg:h-14 lg:px-8 xl:px-10">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <button
          ref={menuButtonRef}
          type="button"
          onClick={onMenuClick}
          aria-label="Abrir menú"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          className="-ml-2 flex h-10 w-10 items-center justify-center rounded-lg text-slate-600 transition-colors hover:bg-slate-100 hover:text-brand-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary cursor-pointer sidebar-desktop:hidden"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>
        <Link href="/platform" className="rounded text-sm font-semibold tracking-tight text-brand-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-primary sidebar-desktop:hidden">OncoScan</Link>
        <ChevronRight className="hidden h-3.5 w-3.5 shrink-0 text-slate-400 sm:block sidebar-desktop:hidden" aria-hidden="true" />
        <span className="hidden truncate text-sm font-medium text-slate-600 sm:block">{currentSection}</span>
      </div>
      <div className="min-w-0 shrink-0">
        <Link href="/platform/ajustes" aria-label="Ver ajustes de mi cuenta" className="flex items-center gap-2.5 rounded-lg p-1 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary">
          <div className="hidden text-right md:block">
            <p className="max-w-[180px] truncate text-xs font-semibold text-slate-700">{userEmail}</p>
            <p className="text-xs text-slate-500">{userRole === "admin" ? "Administrador" : "Médico"}</p>
          </div>
          <div className="flex size-9 items-center justify-center rounded-full border border-slate-200 bg-slate-50 text-brand-primary">
            <User className="size-4" aria-hidden="true" />
          </div>
        </Link>
      </div>
    </header>
  );
}
