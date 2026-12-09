"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { FirmaCanvas } from "@/components/firma-canvas";
import EnviarFxModal from "@/components/reporte/EnviarFxModal";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { CheckCircle2, TriangleAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { BiaConfirm } from "@/components/ui/bia-confirm";
import { ZONA_TODAS, etiquetaZona, limiteAprobacionZona } from "@/lib/coordinador-zona";
import { formatCOP, formatDateDDMMYYYY, parseCOPString } from "@/lib/format";
import { facturaRowToFacturaPdfForLegalizacion } from "@/lib/legalizacion-factura-pdf-map";
import { generarPdfLegalizacion, subirPdfLegalizacion } from "@/lib/legalizacion-pdf-client";
import { getCellCaseInsensitive } from "@/lib/sheet-cell";
import { cn } from "@/lib/utils";
import { AuditorFacturasPanel, type PanelFactura } from "@/components/shared/auditor-facturas-panel";

type FacturaRow = Record<string, unknown>;
type ReporteRow = Record<string, string>;
type ResultadoEnvio = { ok: boolean; mensaje: string; facturas?: number; total?: number };

function facturaEstadoEffective(f: FacturaRow): string {
  return String(getCellCaseInsensitive(f, "Estado", "Legalizado", "Verificado") || "Pendiente");
}

function reporteId(r: ReporteRow): string {
  return String(r.ID_Reporte || r.ID || "").trim();
}

export function ReporteCoordinadorClient() {
  const { data } = useSession();
  const sectorPropio = String(data?.user?.sector || "");
  // Zona de operación: su zona, o "Todas" si es coordinador multizona (Bogotá y Costa Caribe).
  const sector = String(data?.user?.zona || sectorPropio);
  const coordinador = String(data?.user?.responsable || data?.user?.name || "");
  const zonaLabel = etiquetaZona(sector);
  const limite = limiteAprobacionZona(sector);

  const [tab, setTab] = useState<"nuevo" | "pdfs">("nuevo");
  const [desde, setDesde] = useState("");
  const [hasta, setHasta] = useState("");
  const [loading, setLoading] = useState(false);
  const [lista, setLista] = useState<FacturaRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [signOpen, setSignOpen] = useState(false);
  const [procesando, setProcesando] = useState(false);
  const [yaEnviando, setYaEnviando] = useState(false);
  // El resultado se conserva al cerrar para que el texto no desaparezca durante la animación de salida
  const [resultadoEnvio, setResultadoEnvio] = useState<ResultadoEnvio | null>(null);
  const [resultadoAbierto, setResultadoAbierto] = useState(false);

  const [repLoading, setRepLoading] = useState(true);
  const [reportes, setReportes] = useState<ReporteRow[]>([]);
  const [confirmEliminarId, setConfirmEliminarId] = useState<string | null>(null);
  const [errEliminar, setErrEliminar] = useState("");
  const [resumenIA, setResumenIA] = useState("");
  const [cargandoResumen, setCargandoResumen] = useState(false);
  const [fxReporte, setFxReporte] = useState<ReporteRow | null>(null);
  const [generandoPdfId, setGenerandoPdfId] = useState<string | null>(null);
  const [errPdf, setErrPdf] = useState("");
  const [etapaEnvio, setEtapaEnvio] = useState("");

  const cargarReportes = useCallback(async () => {
    setRepLoading(true);
    try {
      const res = await fetch("/api/legalizaciones");
      const json = await res.json().catch(() => ({ data: [] }));
      setReportes(Array.isArray(json.data) ? json.data : []);
    } catch {
      setReportes([]);
    } finally {
      setRepLoading(false);
    }
  }, []);

  useEffect(() => {
    void cargarReportes();
  }, [cargarReportes]);

  async function cargarDisponibles() {
    setLoading(true);
    try {
      const q = new URLSearchParams({
        zonaSector: sector,
        estado: "aprobada",
        desde,
        hasta,
      });
      const res = await fetch(`/api/facturas?${q}`);
      const json = await res.json().catch(() => ({ data: [] }));
      const raw = (Array.isArray(json.data) ? json.data : []) as FacturaRow[];
      const filtradas = raw.filter((f: FacturaRow) => {
        const est = facturaEstadoEffective(f).toLowerCase();
        if (est === "completada") return false;
        return est === "aprobada";
      });
      setLista(filtradas);
      setSelected(new Set());
    } catch {
      setLista([]);
    } finally {
      setLoading(false);
    }
  }

  const selectedRows = useMemo(
    () => lista.filter((f) => selected.has(String(getCellCaseInsensitive(f, "ID_Factura", "ID")))),
    [lista, selected]
  );

  const totalSeleccionado = useMemo(
    () =>
      selectedRows.reduce(
        (acc, f) => acc + parseCOPString(getCellCaseInsensitive(f, "Valor", "Monto_Factura")),
        0
      ),
    [selectedRows]
  );

  useEffect(() => {
    if (selectedRows.length === 0) {
      setResumenIA("");
      return;
    }

    const timer = setTimeout(() => {
      void (async () => {
        setCargandoResumen(true);
        try {
          const facturas = selectedRows.map((f) => ({
            proveedor: String(getCellCaseInsensitive(f, "Razon_Social", "Proveedor") || ""),
            concepto: String(getCellCaseInsensitive(f, "Tipo_servicio", "Observacion") || ""),
            valor: String(getCellCaseInsensitive(f, "Monto_Factura", "Valor") || "0"),
            fecha: String(getCellCaseInsensitive(f, "Fecha_Factura", "Fecha") || ""),
            tipoFactura: String(getCellCaseInsensitive(f, "Tipo_Factura") || ""),
          }));

          const res = await fetch("/api/ia/resumen-reporte", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              facturas,
              coordinador: data?.user?.responsable || data?.user?.name || "",
              sector: sectorPropio,
              total: totalSeleccionado,
              limite,
            }),
          });

          if (res.ok) {
            const resData = (await res.json().catch(() => ({}))) as { resumen?: string };
            setResumenIA(resData.resumen || "");
          }
        } catch {
          setResumenIA("");
        } finally {
          setCargandoResumen(false);
        }
      })();
    }, 1000);

    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedRows.length, totalSeleccionado, limite]);

  const superaLimite = totalSeleccionado > limite;
  const pctBarra = limite > 0 ? Math.min(100, (totalSeleccionado / limite) * 100) : 0;

  function toggleId(id: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(id);
    else next.delete(id);
    setSelected(next);
  }

  function mostrarResultado(r: ResultadoEnvio) {
    setResultadoEnvio(r);
    setResultadoAbierto(true);
  }

  async function onFirmaLista(firmaDataUrl: string) {
    if (yaEnviando || !selectedRows.length || superaLimite) return;
    setYaEnviando(true);
    setSignOpen(false);
    setProcesando(true);

    const user = data?.user;
    const userArea = String(user?.area || "");

    try {
      const facturasIds = selectedRows.map((f) => String(getCellCaseInsensitive(f, "ID_Factura", "ID")));
      const facturasPdf = selectedRows.map((f) =>
        facturaRowToFacturaPdfForLegalizacion(f, { area: userArea })
      );

      // El PDF se genera ahora, con la firma de la coordinadora: no hay que esperar al administrador.
      // Si falla, el reporte se envía igual y el PDF se puede generar después desde «Mis reportes».
      let pdfUrl = "";
      let pdfFallo = false;
      let etapa = "preparando";
      try {
        const alSeguir = (e: string) => {
          etapa = e;
          setEtapaEnvio(e);
        };
        const blob = await generarPdfLegalizacion({
          reporte: {
            Sector: sectorPropio,
            Coordinador: coordinador,
            Firma_Coordinador: firmaDataUrl,
            Facturas_IDs: JSON.stringify(facturasPdf),
          },
          limite: limiteAprobacionZona(sectorPropio),
          firmaAdmin: "",
          sectorPorDefecto: sectorPropio || "Bogota",
          facturasLocales: selectedRows,
          onEtapa: alSeguir,
        });
        pdfUrl = await subirPdfLegalizacion({
          blob,
          sector: sectorPropio,
          responsable: coordinador,
          onEtapa: alSeguir,
        });
      } catch (e) {
        console.error(`[reporte] no se pudo generar el PDF (paso "${etapa}"):`, e);
        pdfFallo = true;
        pdfUrl = "";
      }
      setEtapaEnvio("guardando el reporte");

      const res = await fetch("/api/legalizaciones", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          periodoDe: desde,
          periodoHasta: hasta,
          total: totalSeleccionado,
          facturasIds,
          facturasPdf,
          firmaCoordinador: firmaDataUrl,
          pdfUrl,
        }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        mostrarResultado({ ok: false, mensaje: err.error || "Error al guardar el reporte" });
        return;
      }

      mostrarResultado({
        ok: true,
        mensaje: pdfFallo
          ? "Tu reporte quedó guardado, pero no se pudo generar el PDF. Genéralo desde «Mis reportes» con el botón «Generar PDF»."
          : "Tu reporte quedó guardado y el PDF ya está listo en «Mis reportes». Ya puedes enviarlo a Form Finance; la firma del administrador es opcional y, si la da, el PDF se regenera con las dos firmas.",
        facturas: selectedRows.length,
        total: totalSeleccionado,
      });
      // Las facturas legalizadas salen de la lista para que no se puedan volver a enviar
      const enviadas = new Set(facturasIds);
      setLista((prev) => prev.filter((f) => !enviadas.has(String(getCellCaseInsensitive(f, "ID_Factura", "ID")))));
      setSelected(new Set());
      setTab("pdfs");
      await cargarReportes();
    } catch (e) {
      console.error("onFirmaLista error:", e);
      mostrarResultado({ ok: false, mensaje: "Error al enviar el reporte. Intenta de nuevo." });
    } finally {
      setProcesando(false);
      setYaEnviando(false);
      setEtapaEnvio("");
    }
  }

  /** Genera (o vuelve a generar) el PDF de un reporte que aún no tiene la firma del administrador. */
  async function generarPdfReporte(r: ReporteRow) {
    const id = reporteId(r);
    if (!id || generandoPdfId) return;
    setErrPdf("");
    setGenerandoPdfId(id);
    let etapa = "preparando";
    try {
      const sectorRep = String(r.Sector || sectorPropio);
      const creado = new Date(String(r.Fecha_ISO || ""));
      const blob = await generarPdfLegalizacion({
        reporte: r,
        limite: limiteAprobacionZona(sectorRep),
        firmaAdmin: String(r.Firma_Admin || r.FirmaAdmin || ""),
        sectorPorDefecto: sectorPropio || "Bogota",
        facturasLocales: [],
        fechaGeneracion: Number.isNaN(creado.getTime()) ? undefined : creado.toLocaleDateString("es-CO"),
        onEtapa: (e) => {
          etapa = e;
        },
      });
      const url = await subirPdfLegalizacion({
        blob,
        sector: sectorRep === "Bogota" || sectorRep === "Costa Caribe" ? sectorRep : sectorPropio,
        responsable: coordinador,
        onEtapa: (e) => {
          etapa = e;
        },
      });
      etapa = "guardando el PDF";
      const res = await fetch(`/api/legalizaciones/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ regenerarPdf: true, pdfUrl: url }),
      });
      if (!res.ok) {
        const pj = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(pj.error || `HTTP ${res.status}`);
      }
      await cargarReportes();
    } catch (e) {
      console.error(`[reporte] error generando el PDF (paso "${etapa}"):`, e);
      setErrPdf(`No se pudo generar el PDF (falló en "${etapa}"): ${e instanceof Error ? e.message : "sin detalle"}`);
    } finally {
      setGenerandoPdfId(null);
    }
  }

  async function eliminarReporteConfirmado(id: string) {
    if (!id) return;
    setErrEliminar("");
    try {
      const res = await fetch(`/api/legalizaciones/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (res.ok) {
        await cargarReportes();
      } else {
        const body = await res.json().catch(() => ({}));
        setErrEliminar(body?.error || `Error al eliminar (${res.status})`);
      }
    } catch {
      setErrEliminar("Error de red al eliminar el reporte");
    }
  }

  function estadoReporteBadge(estado: string) {
    const e = estado.toLowerCase();
    if (e.includes("enviado fx")) {
      return (
        <Badge className="border-foreground/20 bg-foreground/15 text-foreground">{estado}</Badge>
      );
    }
    if (e.includes("firmado")) {
      return (
        <Badge className="border-emerald-500/30 bg-emerald-500/20 text-success">{estado}</Badge>
      );
    }
    if (e.includes("pendiente")) {
      return (
        <Badge className="border-amber-500/30 bg-amber-500/20 text-warning">{estado}</Badge>
      );
    }
    return <Badge className="border-border bg-muted text-muted-foreground">{estado}</Badge>;
  }

  return (
    <div className="space-y-6">
      {confirmEliminarId ? (
        <BiaConfirm
          mensaje="¿Eliminar este reporte?"
          confirmLabel="Eliminar"
          onCancelar={() => setConfirmEliminarId(null)}
          onConfirmar={() => {
            const id = confirmEliminarId;
            setConfirmEliminarId(null);
            void eliminarReporteConfirmado(id);
          }}
        />
      ) : null}
      {errEliminar ? <p className="text-sm text-danger">{errEliminar}</p> : null}
      {/* Resultado del envío: vive fuera de las pestañas porque al enviar se pasa a «Mis reportes» */}
      <Dialog open={resultadoAbierto} onOpenChange={setResultadoAbierto}>
        <DialogContent className="text-foreground">
          <DialogHeader className="items-center text-center">
            {resultadoEnvio?.ok ? (
              <CheckCircle2 className="h-10 w-10 text-success" strokeWidth={1.6} aria-hidden />
            ) : (
              <TriangleAlert className="h-10 w-10 text-danger" strokeWidth={1.6} aria-hidden />
            )}
            <DialogTitle>{resultadoEnvio?.ok ? "Reporte enviado" : "No se pudo enviar"}</DialogTitle>
            <DialogDescription>{resultadoEnvio?.mensaje}</DialogDescription>
          </DialogHeader>
          {resultadoEnvio?.ok ? (
            <dl className="grid grid-cols-2 gap-3 text-center text-sm">
              <div className="glass-strong p-3">
                <dt className="text-xs text-muted-foreground">Facturas</dt>
                <dd className="font-semibold tabular-nums">{resultadoEnvio.facturas}</dd>
              </div>
              <div className="glass-strong p-3">
                <dt className="text-xs text-muted-foreground">Total</dt>
                <dd className="font-semibold tabular-nums">{formatCOP(resultadoEnvio.total ?? 0)}</dd>
              </div>
            </dl>
          ) : null}
          <DialogFooter>
            <Button type="button" onClick={() => setResultadoAbierto(false)}>
              Entendido
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={tab === "nuevo" ? "default" : "outline"}
          className={cn(tab === "nuevo" ? "bg-bia-aqua text-bia-blue font-semibold" : "border-bia-gray/30")}
          onClick={() => setTab("nuevo")}
        >
          📋 Nuevo reporte
        </Button>
        <Button
          type="button"
          variant={tab === "pdfs" ? "default" : "outline"}
          className={cn(tab === "pdfs" ? "bg-bia-aqua text-bia-blue font-semibold" : "border-bia-gray/30")}
          onClick={() => setTab("pdfs")}
        >
          📄 PDFs
        </Button>
      </div>

      {tab === "nuevo" ? (
        <>
          <Card className="text-foreground">
            <CardHeader>
              <CardTitle>Paso 1 — Período y facturas aprobadas</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="space-y-1">
                <Label>Desde</Label>
                <Input
                  type="date"
                  value={desde}
                  onChange={(e) => setDesde(e.target.value)}
                  className="bg-bia-blue border-bia-gray/40"
                />
              </div>
              <div className="space-y-1">
                <Label>Hasta</Label>
                <Input
                  type="date"
                  value={hasta}
                  onChange={(e) => setHasta(e.target.value)}
                  className="bg-bia-blue border-bia-gray/40"
                />
              </div>
              <Button
                type="button"
                className="bg-bia-aqua text-bia-blue font-semibold hover:bg-bia-blue-mid"
                onClick={() => void cargarDisponibles()}
                disabled={loading || !desde || !hasta}
              >
                {loading ? "Cargando..." : "Cargar facturas disponibles"}
              </Button>
            </CardContent>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="text-foreground lg:col-span-2">
              <CardHeader>
                <CardTitle>Paso 2 — Seleccionar facturas</CardTitle>
              </CardHeader>
              <CardContent className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
  <Checkbox
    checked={lista.length > 0 && selected.size === lista.length}
    onCheckedChange={(v) => {
      if (v === true) {
        setSelected(new Set(lista.map((f) => String(getCellCaseInsensitive(f, "ID_Factura", "ID")))));
      } else {
        setSelected(new Set());
      }
    }}
  />
</TableHead>
                      <TableHead>Fecha</TableHead>
                      <TableHead>Usuario</TableHead>
                      <TableHead>Proveedor</TableHead>
                      <TableHead>NIT</TableHead>
                      <TableHead>Valor</TableHead>
                      <TableHead>Tipo</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={7}>
                          <div className="h-6 animate-pulse rounded bg-bia-blue-mid" />
                        </TableCell>
                      </TableRow>
                    ) : lista.length ? (
                      lista.map((f, i) => {
                        const id = String(getCellCaseInsensitive(f, "ID_Factura", "ID"));
                        return (
                          <TableRow key={`${id}-${i}`}>
                            <TableCell>
                              <Checkbox
                                checked={selected.has(id)}
                                onCheckedChange={(v) => toggleId(id, v === true)}
                              />
                            </TableCell>
                            <TableCell>
                              {formatDateDDMMYYYY(getCellCaseInsensitive(f, "Fecha", "Fecha_Factura"))}
                            </TableCell>
                            <TableCell>{getCellCaseInsensitive(f, "Responsable")}</TableCell>
                            <TableCell>{getCellCaseInsensitive(f, "Proveedor", "Razon_Social") || "-"}</TableCell>
                            <TableCell>{getCellCaseInsensitive(f, "NIT", "Nit_Factura") || "-"}</TableCell>
                            <TableCell>
                              {formatCOP(parseCOPString(getCellCaseInsensitive(f, "Valor", "Monto_Factura")))}
                            </TableCell>
                            <TableCell>{getCellCaseInsensitive(f, "TipoFactura", "Tipo_Factura") || "-"}</TableCell>
                          </TableRow>
                        );
                      })
                    ) : (
                      <TableRow>
                        <TableCell colSpan={7} className="text-bia-gray">
                          Indique fechas y cargue facturas aprobadas aún no incluidas en un reporte
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card className="text-foreground">
              <CardHeader>
                <CardTitle>Paso 3 — Resumen y firma</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p>
                  Facturas seleccionadas: <strong>{selectedRows.length}</strong>
                </p>
                <p>
                  Total: <strong>{formatCOP(totalSeleccionado)}</strong>
                </p>
                <p>
                  Límite zona ({zonaLabel}): <strong>{formatCOP(limite)}</strong>
                </p>
                <div className="h-3 w-full overflow-hidden rounded-full bg-bia-blue-mid">
                  <div
                    className={`h-full transition-all ${superaLimite ? "bg-red-500" : "bg-emerald-500"}`}
                    style={{ width: `${pctBarra}%` }}
                  />
                </div>
                {superaLimite ? (
                  <p className="text-danger">Supera el límite de la zona. Reduzca la selección.</p>
                ) : null}

                <div className="mb-4 rounded-xl border border-foreground/15 bg-foreground/5 p-4">
                  <div className="mb-2 flex items-center gap-2">
                    <div className="flex h-5 w-5 items-center justify-center rounded-full bg-foreground/15 text-xs">
                      ✨
                    </div>
                    <span className="text-xs font-semibold text-foreground">Análisis automático</span>
                    {cargandoResumen ? (
                      <span className="animate-pulse text-xs text-muted-foreground">Analizando...</span>
                    ) : null}
                  </div>
                  {resumenIA ? (
                    <p className="text-sm leading-relaxed text-foreground">{resumenIA}</p>
                  ) : !cargandoResumen && selectedRows.length > 0 ? (
                    <p className="text-xs italic text-muted-foreground">No se pudo generar el análisis.</p>
                  ) : !cargandoResumen ? (
                    <p className="text-xs italic text-muted-foreground">Selecciona facturas para ver el análisis.</p>
                  ) : null}
                </div>

                <AuditorFacturasPanel
                  facturas={selectedRows.map<PanelFactura>((f) => ({
                    idFactura: String(getCellCaseInsensitive(f, "ID_Factura", "ID")),
                    numFactura: String(getCellCaseInsensitive(f, "Num_Factura", "NumFactura") || ""),
                    nit: String(getCellCaseInsensitive(f, "NIT", "Nit_Factura") || ""),
                    proveedor: String(getCellCaseInsensitive(f, "Proveedor", "Razon_Social") || ""),
                    concepto: String(getCellCaseInsensitive(f, "Concepto", "Observacion") || ""),
                    tipoServicio: String(getCellCaseInsensitive(f, "Tipo_servicio", "ServicioDeclarado") || ""),
                    responsable: String(getCellCaseInsensitive(f, "Responsable") || ""),
                    fecha: String(getCellCaseInsensitive(f, "Fecha_Factura", "Fecha") || ""),
                    valor: parseCOPString(String(getCellCaseInsensitive(f, "Monto_Factura", "Valor") || "0")),
                  }))}
                  coordinador={coordinador}
                  sector={sector === ZONA_TODAS ? zonaLabel : sector}
                />

                <Button
                  type="button"
                  className="mt-4 w-full bg-bia-aqua text-bia-blue font-semibold hover:bg-bia-blue-mid"
                  disabled={!selectedRows.length || superaLimite || procesando || yaEnviando}
                  onClick={() => setSignOpen(true)}
                >
                  {yaEnviando ? "Enviando..." : "Firmar y enviar al administrador"}
                </Button>
              </CardContent>
            </Card>
          </div>

          <Dialog open={signOpen} onOpenChange={setSignOpen}>
            <DialogContent className="max-w-lg border-bia-gray/20 bg-bia-blue-mid text-foreground">
              <DialogHeader>
                <DialogTitle>Firma del coordinador</DialogTitle>
              </DialogHeader>
              <FirmaCanvas
                width={400}
                height={200}
                disabled={yaEnviando || procesando}
                onFirma={(b64) => void onFirmaLista(b64)}
                onLimpiar={() => {}}
              />
              {procesando ? (
                <p className="text-sm text-bia-gray-light">
                  {etapaEnvio ? `Generando el PDF y enviando el reporte (${etapaEnvio})...` : "Enviando reporte..."}
                </p>
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      ) : (
        <Card className="text-foreground">
          <CardHeader>
            <CardTitle>Mis reportes — {coordinador}</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {errPdf ? <p className="mb-3 text-sm text-danger">{errPdf}</p> : null}
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Fecha</TableHead>
                  <TableHead>Período</TableHead>
                  <TableHead>Total</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="text-right">Acciones</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {repLoading ? (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <div className="h-6 animate-pulse rounded bg-bia-blue-mid" />
                    </TableCell>
                  </TableRow>
                ) : reportes.length ? (
                  reportes.map((r, i) => {
                    const id = reporteId(r);
                    const pdfUrl = String(r.PDF_URL || "").trim();
                    const est = String(r.Estado || "");
                    const enviado = est.toLowerCase().includes("enviado fx");
                    return (
                      <TableRow key={`${id}-${i}`}>
                        <TableCell>{r.Fecha_Creacion || r.Fecha_ISO || "—"}</TableCell>
                        <TableCell className="whitespace-nowrap text-xs">
                          {r.Periodo_Desde || r.Periodo || "—"} → {r.Periodo_Hasta || "—"}
                        </TableCell>
                        <TableCell>{formatCOP(parseCOPString(String(r.Total || r.TotalAprobado || "0")))}</TableCell>
                        <TableCell>{estadoReporteBadge(est)}</TableCell>
                        <TableCell className="text-right">
                          <div className="flex flex-wrap justify-end gap-2">
                            {pdfUrl ? (
                              <a
                                href={pdfUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center glass px-3 py-1.5 text-xs text-foreground hover:bg-muted"
                              >
                                ⬇ Descargar PDF
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void generarPdfReporte(r)}
                                disabled={generandoPdfId !== null}
                                title="Este reporte no tiene PDF guardado: se genera con tu firma"
                                className="glass px-3 py-1.5 text-xs text-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                {generandoPdfId === id ? "Generando…" : "📄 Generar PDF"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setFxReporte(r)}
                              disabled={enviado}
                              title={enviado ? "Este reporte ya fue enviado" : "Abrir Form Finance"}
                              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                                enviado
                                  ? "cursor-default border border-foreground/20 bg-foreground/10 text-foreground"
                                  : "bg-brand text-brand-foreground hover:bg-brand/90 disabled:cursor-not-allowed disabled:opacity-60"
                              }`}
                            >
                              {enviado ? "✓ Ya enviado" : "📧 Form Finance"}
                            </button>
                            {est.toLowerCase() === "pendiente admin" ? (
                              <span className="self-center text-xs text-muted-foreground">
                                Firma del admin opcional
                              </span>
                            ) : null}
                            {est.toLowerCase() === "pendiente admin" ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="border-red-500/30 text-danger"
                                onClick={() => setConfirmEliminarId(id)}
                              >
                                🗑️ Eliminar
                              </Button>
                            ) : null}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell colSpan={5} className="text-bia-gray">
                      No hay reportes registrados
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <EnviarFxModal
        reporte={fxReporte}
        open={!!fxReporte}
        onClose={() => setFxReporte(null)}
        onSuccess={(reportId) => {
          setReportes((prev) =>
            prev.map((r) => (reporteId(r) === reportId ? { ...r, Estado: "Enviado FX" } : r))
          );
          setTimeout(() => setFxReporte(null), 1500);
        }}
      />
    </div>
  );
}
