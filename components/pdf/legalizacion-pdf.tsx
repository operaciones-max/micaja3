"use client";

import { Document, Font, Image, Page, StyleSheet, Text, View } from "@react-pdf/renderer";
import { LOGO_PDF_DATA_URI } from "@/lib/logo-pdf";
import { normalizeFirmaDataUrlForPdf } from "@/lib/drive-image-url";

Font.register({
  family: "Roboto",
  fonts: [
    {
      src: "https://cdnjs.cloudflare.com/ajax/libs/ink/3.1.10/fonts/Roboto/roboto-light-webfont.ttf",
      fontWeight: 300,
    },
    {
      src: "https://cdnjs.cloudflare.com/ajax/libs/ink/3.1.10/fonts/Roboto/roboto-regular-webfont.ttf",
      fontWeight: 400,
    },
    {
      src: "https://cdnjs.cloudflare.com/ajax/libs/ink/3.1.10/fonts/Roboto/roboto-medium-webfont.ttf",
      fontWeight: 500,
    },
    {
      src: "https://cdnjs.cloudflare.com/ajax/libs/ink/3.1.10/fonts/Roboto/roboto-bold-webfont.ttf",
      fontWeight: 700,
    },
    {
      src: "https://cdnjs.cloudflare.com/ajax/libs/ink/3.1.10/fonts/Roboto/roboto-italic-webfont.ttf",
      fontWeight: 400,
      fontStyle: "italic",
    },
  ],
});

// Sin guiones: con las nueve columnas react-pdf partía palabras («Activa-ciones», «FAC-TURA») en lugar
// de pasarlas a la línea siguiente. Las palabras solo se separan en los espacios.
Font.registerHyphenationCallback((palabra) => [palabra]);

export type FacturaPdf = {
  id: string;
  fecha: string;
  proveedor: string;
  /** Número de factura (el nombre se conserva por compatibilidad con los reportes ya guardados). */
  nit: string;
  /** NIT de la empresa que emitió la factura. */
  nitProveedor?: string;
  /** Ciudad de la factura. */
  ciudad?: string;
  concepto: string;
  valor: string | number;
  tipoFactura: string;
  area: string;
  imagenUrl?: string;
  driveFileId?: string;
};

export type LegalizacionPdfProps = {
  coordinador: {
    responsable: string;
    cargo: string;
    cedula?: string;
    sector: string;
    area: string;
  };
  facturas: FacturaPdf[];
  firmaCoordinador: string;
  firmaAdmin?: string;
  fechaGeneracion: string;
  limiteZona: number;
};

export { normalizeFirmaDataUrlForPdf };

function valorNum(v: unknown): number {
  if (v == null) return 0;
  if (typeof v === "number") return Number.isNaN(v) ? 0 : v;
  const s = String(v).replace(/\$/g, "").replace(/\s/g, "").trim();
  if (!s) return 0;
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return parseInt(s.replace(/\./g, ""), 10);
  if (s.includes(",")) return parseFloat(s.replace(/\./g, "").replace(",", ".")) || 0;
  return parseInt(s.replace(/\./g, ""), 10) || 0;
}

function formatCOPpdf(n: number): string {
  if (!n) return "$0";
  return "$" + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** OPS en PDF sin tildes problemáticas en algunos renderers. */
function textoCentroCostosPdf(s: string): string {
  const t = (s || "--").trim() || "--";
  return t.replace(/ó/g, "o").replace(/Ó/g, "O").replace(/é/g, "e").replace(/É/g, "E");
}

function textoConceptoCelda(concepto: string): string {
  const c = (concepto || "").trim();
  if (!c || c.startsWith("data:")) return "--";
  return c;
}

/** Ancho de cada columna de la tabla, en % de la hoja (suman 100). */
const ANCHO_COL = { no: 5, concepto: 13, factura: 15, nit: 11.5, ciudad: 11.5, centro: 12, categoria: 10.5, fecha: 10, valor: 11.5 };
const ANCHO_UTIL_PT = 595.28 - 60; // A4 menos el margen de la página (30 + 30)

/**
 * Tamaño de letra de una celda para que su palabra más larga quepa en la columna: los números de
 * factura pueden tener 18 dígitos o más y, sin ajuste, se montan sobre la columna de al lado.
 */
function fuenteCelda(texto: string, pctColumna: number): number {
  const palabra = Math.max(1, ...String(texto ?? "").split(/\s+/).map((w) => w.length));
  const caben = (pctColumna * ANCHO_UTIL_PT) / 100 / 4.6 - 1.5; // caracteres a 8 pt, menos el relleno de la celda
  if (palabra <= caben) return 8;
  return Math.max(5.5, Math.floor(((8 * caben) / palabra) * 2) / 2);
}

const styles = StyleSheet.create({
  page: { fontFamily: "Roboto", fontSize: 9, padding: 30, color: "#1a1a1a" },
  title: { fontSize: 14, fontWeight: 700, textAlign: "center", marginBottom: 12 },
  logoContainer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 14,
    paddingBottom: 8,
    borderBottomWidth: 0.5,
    borderBottomColor: "#e0e0e0",
  },
  logoImg: { width: 26, height: 26 },
  logoTexto: {
    fontSize: 24,
    fontWeight: 700,
    color: "#0a0a0a",
    fontFamily: "Roboto",
    letterSpacing: 0.5,
  },
  infoGrid: { flexDirection: "row", marginBottom: 14, gap: 20 },
  infoCol: { flex: 1 },
  labelRow: { flexDirection: "row", marginBottom: 3 },
  label: { fontWeight: 700, width: 120, fontSize: 8 },
  value: { flex: 1, fontSize: 8 },
  tableHeader: { flexDirection: "row", backgroundColor: "#1a1a2e", color: "#ffffff", fontWeight: 700, fontSize: 8 },
  tableRow: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: "#cccccc" },
  td: { paddingVertical: 4, paddingHorizontal: 3, fontSize: 8, borderRightWidth: 0.5, borderRightColor: "#cccccc" },
  // Nueve columnas: los anchos dejan que cada palabra (p. ej. «Activaciones», «Electronica») quepa
  // entera, para que el PDF no la parta con guiones.
  wNo: { width: `${ANCHO_COL.no}%` },
  wConcepto: { width: `${ANCHO_COL.concepto}%` },
  wFactura: { width: `${ANCHO_COL.factura}%` },
  wNit: { width: `${ANCHO_COL.nit}%` },
  wCiudad: { width: `${ANCHO_COL.ciudad}%` },
  wCentro: { width: `${ANCHO_COL.centro}%` },
  wCategoria: { width: `${ANCHO_COL.categoria}%` },
  wFecha: { width: `${ANCHO_COL.fecha}%` },
  wValor: { width: `${ANCHO_COL.valor}%` },
  tdLast: { borderRightWidth: 0 },
  totalRow: { flexDirection: "row", justifyContent: "flex-end", padding: 4, fontWeight: 700, fontSize: 9 },
  legalNote: { fontSize: 7, color: "#555", marginTop: 8, marginBottom: 12 },
  sigRow: { flexDirection: "row", marginTop: 16 },
  sigBox: { flex: 1 },
  sigLabel: { fontSize: 8, marginBottom: 4 },
  sigImg: { width: 120, height: 50, objectFit: "contain", marginBottom: 4 },
  sigName: { fontSize: 8, fontWeight: 700 },
  sigCargo: { fontSize: 7, color: "#555" },
  adjPage: { fontFamily: "Roboto", fontSize: 9, padding: 30 },
  adjTitle: { fontSize: 13, fontWeight: 700, textAlign: "center", marginBottom: 16 },
  adjBlockWrap: { marginBottom: 20 },
  adjHeading: { fontSize: 10, fontWeight: 700, marginBottom: 4, fontFamily: "Roboto" },
  adjMeta: { fontSize: 8, color: "#555", marginBottom: 6, fontFamily: "Roboto" },
  adjImg: { width: "100%", height: 440, objectFit: "contain" },
  adjSep: { borderBottomWidth: 1, borderBottomColor: "#ddd", marginTop: 12 },
});

export function LegalizacionPdf({
  coordinador,
  facturas,
  firmaCoordinador,
  firmaAdmin,
  fechaGeneracion,
  limiteZona,
}: LegalizacionPdfProps) {
  const total = facturas.reduce((acc, f) => acc + valorNum(f.valor), 0);
  const ejecutado = limiteZona > 0 ? Math.round((total / limiteZona) * 100) : 0;
  const firmaCoordSrc = firmaCoordinador ? normalizeFirmaDataUrlForPdf(firmaCoordinador) : "";
  const firmaAdminSrc = firmaAdmin ? normalizeFirmaDataUrlForPdf(firmaAdmin) : "";

  return (
    <Document>
      <Page size="A4" style={styles.page}>
        <View style={styles.logoContainer}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- logo en PDF */}
          <Image style={styles.logoImg} src={LOGO_PDF_DATA_URI} />
          <Text style={styles.logoTexto}>Bia</Text>
        </View>
        <Text style={styles.title}>LEGALIZACION DE CAJA MENOR GASTOS</Text>

        <View style={styles.infoGrid}>
          <View style={styles.infoCol}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Nombre:</Text>
              <Text style={styles.value}>{coordinador.responsable}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Cargo:</Text>
              <Text style={styles.value}>{coordinador.cargo}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>CC:</Text>
              <Text style={styles.value}>{coordinador.cedula || "--"}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Subsidiaria:</Text>
              <Text style={styles.value}>BIA ENERGY SAS ESP</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Resp. Autorizacion:</Text>
              <Text style={styles.value}>Hernan Manjarres</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Cuenta Mayor:</Text>
              <Text style={styles.value}>11051015</Text>
            </View>
          </View>
          <View style={styles.infoCol}>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Fecha:</Text>
              <Text style={styles.value}>{fechaGeneracion}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Ciudad:</Text>
              <Text style={styles.value}>{coordinador.sector}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Monto Asignado:</Text>
              <Text style={styles.value}>{formatCOPpdf(limiteZona)}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Valor a Reembolsar:</Text>
              <Text style={styles.value}>{formatCOPpdf(total)}</Text>
            </View>
            <View style={styles.labelRow}>
              <Text style={styles.label}>Ejecutado:</Text>
              <Text style={styles.value}>{ejecutado}%</Text>
            </View>
          </View>
        </View>

        <View style={styles.tableHeader}>
          <Text style={[styles.td, styles.wNo]}>No.</Text>
          <Text style={[styles.td, styles.wConcepto]}>CONCEPTO</Text>
          <Text style={[styles.td, styles.wFactura]}>No. FACTURA</Text>
          <Text style={[styles.td, styles.wNit]}>NIT</Text>
          <Text style={[styles.td, styles.wCiudad]}>CIUDAD</Text>
          <Text style={[styles.td, styles.wCentro]}>CENTRO COSTOS</Text>
          <Text style={[styles.td, styles.wCategoria]}>CATEGORIA</Text>
          <Text style={[styles.td, styles.wFecha]}>FECHA</Text>
          <Text style={[styles.td, styles.wValor, styles.tdLast]}>VALOR</Text>
        </View>

        {facturas.map((f, i) => {
          const concepto = textoConceptoCelda(f.concepto);
          const factura = f.nit?.trim() ? f.nit : "--";
          const nitEmpresa = f.nitProveedor?.trim() ? f.nitProveedor : "--";
          const ciudad = f.ciudad?.trim() ? f.ciudad : "--";
          const centro = textoCentroCostosPdf(f.area || "--");
          const categoria = f.tipoFactura || "--";
          return (
            <View key={f.id || `r-${i}`} style={styles.tableRow}>
              <Text style={[styles.td, styles.wNo]}>{i + 1}</Text>
              <Text style={[styles.td, styles.wConcepto, { fontSize: fuenteCelda(concepto, ANCHO_COL.concepto) }]}>{concepto}</Text>
              <Text style={[styles.td, styles.wFactura, { fontSize: fuenteCelda(factura, ANCHO_COL.factura) }]}>{factura}</Text>
              <Text style={[styles.td, styles.wNit, { fontSize: fuenteCelda(nitEmpresa, ANCHO_COL.nit) }]}>{nitEmpresa}</Text>
              <Text style={[styles.td, styles.wCiudad, { fontSize: fuenteCelda(ciudad, ANCHO_COL.ciudad) }]}>{ciudad}</Text>
              <Text style={[styles.td, styles.wCentro, { fontSize: fuenteCelda(centro, ANCHO_COL.centro) }]}>{centro}</Text>
              <Text style={[styles.td, styles.wCategoria, { fontSize: fuenteCelda(categoria, ANCHO_COL.categoria) }]}>{categoria}</Text>
              <Text style={[styles.td, styles.wFecha]}>{f.fecha || "--"}</Text>
              <Text style={[styles.td, styles.wValor, styles.tdLast]}>{formatCOPpdf(valorNum(f.valor))}</Text>
            </View>
          );
        })}

        <View style={styles.totalRow}>
          <Text>
            Total: {formatCOPpdf(total)} COP
          </Text>
        </View>

        <Text style={styles.legalNote}>
          (*) TODOS LOS GASTOS DEBEN ENCONTRARSE DEBIDAMENTE SOPORTADOS Y TODAS LAS FACTURAS DEBEN ESTAR A NOMBRE
          DE BIA ENERGY S.A.S. C.S.P NIT 901.588.413-2.
        </Text>

        <View style={styles.sigRow}>
          <View style={styles.sigBox}>
            <Text style={styles.sigLabel}>Empleado que legaliza:</Text>
            {firmaCoordSrc ? (
              /* eslint-disable-next-line jsx-a11y/alt-text -- firma en PDF */
              <Image style={styles.sigImg} src={firmaCoordSrc} />
            ) : null}
            <Text style={styles.sigName}>{coordinador.responsable}</Text>
            <Text style={styles.sigCargo}>{coordinador.cargo}</Text>
          </View>
          <View style={styles.sigBox}>
            <Text style={styles.sigLabel}>Jefe directo (Aprueba):</Text>
            {firmaAdminSrc ? (
              /* eslint-disable-next-line jsx-a11y/alt-text -- firma admin en PDF */
              <Image style={styles.sigImg} src={firmaAdminSrc} />
            ) : null}
            <Text style={styles.sigName}>Hernan Manjarres</Text>
            <Text style={styles.sigCargo}>Manager Field Ops</Text>
          </View>
        </View>
      </Page>

      <Page size="A4" style={styles.adjPage}>
        <Text style={styles.adjTitle}>Facturas Adjuntas</Text>
        {facturas.length === 0 ? (
          <Text style={{ fontSize: 9, color: "#999" }}>Sin facturas en este reporte.</Text>
        ) : (
          facturas.map((f, i) => {
            const raw = f.imagenUrl?.trim() || "";
            const imgSrc = raw.startsWith("data:") || raw.startsWith("http://") || raw.startsWith("https://") ? raw : null;
            return (
              <View key={f.id || `a-${i}`} style={styles.adjBlockWrap} wrap={false}>
                <Text style={styles.adjHeading}>
                  Factura {i + 1} — {f.proveedor || "--"}
                </Text>
                <Text style={styles.adjMeta}>
                  No. Factura: {f.nit || "--"} | Fecha: {f.fecha || "--"} | Valor:{" "}
                  {formatCOPpdf(valorNum(f.valor))}
                </Text>
                {imgSrc ? (
                  /* eslint-disable-next-line jsx-a11y/alt-text -- adjunto en PDF */
                  <Image style={styles.adjImg} src={imgSrc} />
                ) : (
                  <Text style={{ fontSize: 8, color: "#999", fontStyle: "italic", fontFamily: "Roboto" }}>
                    {f.imagenUrl ? "Imagen no disponible" : "Sin imagen adjunta"}
                  </Text>
                )}
                {i < facturas.length - 1 ? <View style={styles.adjSep} /> : null}
              </View>
            );
          })
        )}
      </Page>
    </Document>
  );
}

/** Payload serializable para guardar y regenerar el PDF (p. ej. en Sheets). */
export type LegalizacionPdfStoredPayload = {
  coordinador: LegalizacionPdfProps["coordinador"];
  facturas: FacturaPdf[];
  firmaCoordinador: string;
  firmaAdmin?: string;
  fechaGeneracion: string;
  limiteZona: number;
};

export function legalizacionPdfPropsFromPayload(p: LegalizacionPdfStoredPayload): LegalizacionPdfProps {
  return {
    coordinador: p.coordinador,
    facturas: p.facturas,
    firmaCoordinador: p.firmaCoordinador,
    firmaAdmin: p.firmaAdmin,
    fechaGeneracion: p.fechaGeneracion,
    limiteZona: p.limiteZona,
  };
}
