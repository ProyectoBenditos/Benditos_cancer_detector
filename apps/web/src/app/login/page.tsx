"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, ArrowRight, FileStack, ScanLine, ShieldCheck, Users } from "lucide-react";
import { createClient } from "@/utils/supabase/client";
import { Button } from "@/components/ui/Button";
import { AlertBanner } from "@/components/ui/AlertBanner";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";

export default function LoginPage() {
    const supabase = createClient();

    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [loading, setLoading] = useState(false);
    const [errorMsg, setErrorMsg] = useState("");

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setErrorMsg("");

        const { error } = await supabase.auth.signInWithPassword({
            email,
            password,
        });

        setLoading(false);

        if (error) {
            setErrorMsg(error.message);
            return;
        }

        // Hard navigation para garantizar que las cookies de sesión
        // lleguen frescas al Server Component (evita race condition con router.push)
        window.location.href = "/platform";
    };

    return (
        <main className="grid min-h-dvh bg-brand-bg lg:grid-cols-2">
            <section className="relative hidden flex-col justify-between overflow-hidden bg-brand-sidebar p-12 text-white lg:flex xl:p-16" aria-label="Acerca de OncoScan">
                <Link href="/" className="flex w-fit items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
                    <Image
                        src="/images/brand/logo-osp-icon-dark.png"
                        alt=""
                        width={40}
                        height={40}
                        priority
                    />
                    <span className="text-2xl font-bold tracking-tight">OncoScan</span>
                </Link>
                <div className="relative my-16 max-w-lg">
                    <div className="mb-8 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/15 bg-white/5">
                        <ScanLine className="h-7 w-7 text-sky-200" aria-hidden="true" />
                    </div>
                    <p className="mb-4 text-xs font-semibold uppercase tracking-widest text-slate-300">Tu espacio de trabajo clínico</p>
                    <h2 className="text-3xl font-bold leading-tight tracking-tight xl:text-4xl">Apoyo a la decisión clínica, en un solo lugar.</h2>
                    <p className="mt-5 text-sm leading-relaxed text-slate-300">Gestiona pacientes, consulta estudios y revisa los resultados del análisis de imágenes pulmonares.</p>
                    <div className="mt-9 space-y-4 border-t border-white/10 pt-7 text-sm text-slate-200">
                        <p className="flex items-center gap-3"><Users className="h-4 w-4 text-sky-200" aria-hidden="true" />Seguimiento de pacientes</p>
                        <p className="flex items-center gap-3"><FileStack className="h-4 w-4 text-sky-200" aria-hidden="true" />Estudios e historial en un mismo espacio</p>
                        <p className="flex items-center gap-3"><ShieldCheck className="h-4 w-4 text-sky-200" aria-hidden="true" />Acceso para profesionales autorizados</p>
                    </div>
                </div>
                <p className="max-w-md border-l border-white/20 pl-4 text-xs leading-relaxed text-slate-400">Herramienta de apoyo investigativo. Los resultados no sustituyen el criterio del especialista.</p>
            </section>

            <section className="flex flex-col px-5 py-7 sm:px-10 lg:px-12">
                <Link href="/" className="inline-flex w-fit items-center gap-2 rounded-lg text-sm text-slate-500 transition-colors hover:text-brand-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-primary">
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />Volver al inicio
                </Link>
                <div className="flex flex-1 items-center justify-center py-10">
                    <Card className="w-full max-w-md p-6 sm:p-9">
                        <div className="mb-8">
                            <div className="mb-6 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-brand-primary">
                                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                            </div>
                            <h1 className="text-2xl font-bold tracking-tight text-slate-800">Bienvenido a OncoScan</h1>
                            <p className="mt-2 text-sm text-slate-500">
                                Ingresa con tu cuenta para acceder a la plataforma.
                            </p>
                        </div>

                        <form onSubmit={handleLogin} className="space-y-5">
                            <Input
                                id="login-email"
                                label="Correo electrónico"
                                name="email"
                                type="email"
                                autoComplete="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                required
                                placeholder="usuario@institucion.edu"
                            />
                            <Input
                                id="login-password"
                                label="Contraseña"
                                name="password"
                                type="password"
                                autoComplete="current-password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                                placeholder="••••••••"
                            />

                            {errorMsg ? (
                                <AlertBanner
                                    variant="error"
                                    title="No pudimos iniciar sesión"
                                    description={errorMsg}
                                />
                            ) : null}

                            <Button
                                type="submit"
                                variant="primary"
                                size="lg"
                                loading={loading}
                                className="w-full"
                            >
                                <span className="flex items-center justify-center gap-2">
                                    {loading ? "Ingresando..." : "Iniciar sesión"}
                                    {!loading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
                                </span>
                            </Button>

                            <p className="text-center text-sm text-slate-500 mt-4">
                                ¿No tienes cuenta?{" "}
                                <Link href="/signup" className="rounded font-semibold text-brand-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary">Solicita acceso</Link>
                            </p>

                            <p className="border-t border-slate-100 pt-5 text-center text-xs text-slate-500">Sistema exclusivo de uso académico controlado</p>
                        </form>
                    </Card>
                </div>
                <p className="text-center text-xs text-slate-500">OncoScan · Plataforma de apoyo clínico</p>
            </section>
        </main>
    );
}
