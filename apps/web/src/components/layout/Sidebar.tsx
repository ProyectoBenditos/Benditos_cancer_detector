"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import {
  Bell, Cpu, FileStack, FileText, Layers, LayoutDashboard, Settings, ShieldCheck, Upload, Users, X,
} from "lucide-react";
import { usePathname } from "next/navigation";

const navigation = [
  {
    label: "Espacio clínico",
    items: [
      { href: "/platform", label: "Dashboard general", icon: LayoutDashboard },
      { href: "/platform/pacientes", label: "Pacientes", icon: Users },
      { href: "/platform/alertas", label: "Centro de alertas", icon: Bell },
    ],
  },
  {
    label: "Estudios",
    items: [
      { href: "/platform/upload", label: "Subir DICOM", icon: Upload },
      { href: "/platform/uploads", label: "Historial DICOM", icon: FileStack },
      { href: "/platform/analyze/batch", label: "Análisis por lote", icon: Layers },
      { href: "/platform/reportes", label: "Reportes", icon: FileText },
    ],
  },
  {
    label: "Sistema",
    items: [
      { href: "/platform/modelo", label: "Detalles del sistema", icon: Cpu },
      { href: "/platform/ajustes", label: "Ajustes", icon: Settings },
    ],
  },
];

const adminNavigation = {
  label: "Administración",
  items: [{ href: "/platform/admin/medicos", label: "Médicos", icon: ShieldCheck }],
};

interface SidebarProps {
  id: string;
  userRole?: string;
  open: boolean;
  onClose: () => void;
  onNavigate: () => void;
}

export function Sidebar({ id, userRole, open, onClose, onNavigate }: SidebarProps) {
  const pathname = usePathname();
  const closeRef = useRef<HTMLButtonElement>(null);
  const groups = userRole === "admin" ? [...navigation, adminNavigation] : navigation;

  useEffect(() => {
    if (open) closeRef.current?.focus();
  }, [open]);

  return (
    <aside
      id={id}
      aria-label="Menú lateral"
      data-open={open}
      className={`platform-sidebar fixed inset-y-0 left-0 z-40 flex h-dvh w-[var(--sidebar-panel-width,15rem)] max-w-[85vw] flex-col border-r border-slate-200/80 bg-white transition-[transform,visibility,width,box-shadow] duration-200 ease-out motion-reduce:transition-none sidebar-desktop:visible sidebar-desktop:translate-x-0 ${
        open ? "visible translate-x-0 shadow-2xl" : "invisible -translate-x-full"
      }`}
    >
      <div className="flex h-16 shrink-0 items-center gap-2 border-b border-slate-200/80 px-3 sidebar-desktop:h-14">
        <Link
          href="/platform"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-2 rounded-lg px-1.5 py-1 focus-visible:outline-2 focus-visible:outline-brand-primary sidebar-desktop:px-1.25"
        >
          <Image src="/images/brand/logo-isotype.png" alt="" width={32} height={32} className="size-8 shrink-0 object-contain" />
          <span className="sidebar-label truncate text-lg font-bold tracking-tight text-brand-primary">OncoScan</span>
        </Link>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Cerrar menú"
          className="ml-auto flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-brand-primary sidebar-desktop:hidden"
        >
          <X className="size-5" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Navegación principal" className="flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        {groups.map(({ label, items }) => (
          <div key={label} className="border-b border-slate-100 py-3 first:pt-0 last:border-b-0">
            <p className="mb-1.5 px-2.5 text-xs font-medium text-slate-500 sidebar-desktop:hidden">{label}</p>
            <ul className="space-y-0.5">
              {items.map(({ href, label: itemLabel, icon: Icon }) => {
                const active = pathname === href || (href !== "/platform" && pathname?.startsWith(`${href}/`));

                return (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={onNavigate}
                      aria-current={active ? "page" : undefined}
                      className={`flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-primary sidebar-desktop:min-h-9 sidebar-desktop:px-3.5 ${
                        active ? "bg-[#e9f0f7] text-brand-primary" : "text-slate-600 hover:bg-slate-100 hover:text-brand-primary"
                      }`}
                    >
                      <Icon className="size-4 shrink-0" aria-hidden="true" />
                      <span className="sidebar-label truncate">{itemLabel}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="flex shrink-0 items-center gap-2.5 border-t border-slate-100 px-5 py-4 text-xs text-slate-500 sidebar-desktop:px-6.5">
        <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
        <span className="sidebar-label truncate">Uso académico controlado</span>
      </div>
    </aside>
  );
}
