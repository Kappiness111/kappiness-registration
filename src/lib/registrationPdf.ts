/**
 * One registration as a downloadable A4 PDF (built in the browser, no print dialog).
 * The consent section uses the wording stored for the version this person accepted,
 * so older registrations show the fee they actually agreed to.
 */
import { CONSENT_TEXT, referralLabel } from '@shared/registration.ts';
import { CLINIC } from './config';
import { consentGivenBy } from './exporters';
import { formatDate, formatDateTime } from './format';
import { getSupabase, type RegistrationRow } from './supabase';

type Consent = { therapyTitle: string; statement: string; understandings: string[]; research: string; fees: string[]; declaration: string };

const FALLBACK: Consent = {
  therapyTitle: CONSENT_TEXT.therapy.title,
  statement: `voluntarily consent to undergo psychological evaluation and/or therapy provided by the clinic.`,
  understandings: [...CONSENT_TEXT.therapy.understandings],
  research: `${CONSENT_TEXT.research.intro} ${CONSENT_TEXT.research.statement}`,
  fees: [...CONSENT_TEXT.fees.items],
  declaration: CONSENT_TEXT.declaration,
};

async function loadConsent(version: string): Promise<Consent> {
  const { data } = await getSupabase().from('consent_versions').select('content').eq('version', version).maybeSingle();
  const c = data?.content as Record<string, any> | undefined;
  if (!c) return FALLBACK;
  return {
    therapyTitle: c.therapy?.title ?? FALLBACK.therapyTitle,
    // stored as "I, [full name], voluntarily consent ... I understand that:"
    statement: String(c.therapy?.statement ?? '')
      .replace(/^I, \[full name\],\s*/, '')
      .replace(/\s*I understand that:\s*$/, '') || FALLBACK.statement,
    understandings: Array.isArray(c.therapy?.understandings) ? c.therapy.understandings : FALLBACK.understandings,
    research: String(c.research ?? FALLBACK.research).replace(/\s*\[Yes \/ No\]\s*$/, ''),
    fees: Array.isArray(c.fees) ? c.fees : FALLBACK.fees,
    declaration: c.declaration ?? FALLBACK.declaration,
  };
}

async function logoDataUrl(): Promise<string | null> {
  try {
    const blob = await (await fetch(`${import.meta.env.BASE_URL}brand/kappiness-logo.png`)).blob();
    return await new Promise((ok, fail) => {
      const fr = new FileReader();
      fr.onload = () => ok(String(fr.result));
      fr.onerror = fail;
      fr.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/** The built-in PDF font has no ₹ sign. */
const t = (s: unknown) => (s === null || s === undefined || s === '' ? '—' : String(s)).replace(/₹\s?/g, 'Rs. ');

const BROWN: [number, number, number] = [92, 58, 38];
const GREY: [number, number, number] = [110, 110, 110];
const RULE: [number, number, number] = [215, 210, 205];

export async function downloadRegistrationPdf(r: RegistrationRow) {
  const [{ jsPDF }, consent, logo] = await Promise.all([import('jspdf'), loadConsent(r.consent_version), logoDataUrl()]);
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, H = 297, M = 16, CW = W - M * 2, BOTTOM = H - 18;
  let y = M;

  const ensure = (need: number) => {
    if (y + need > BOTTOM) {
      doc.addPage();
      y = M;
    }
  };

  // Header
  if (logo) doc.addImage(logo, 'PNG', M, y, 37, 16);
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(0);
  doc.text('Registration record', W - M, y + 5, { align: 'right' });
  doc.setFontSize(12).setTextColor(...BROWN);
  doc.text(r.registration_id, W - M, y + 11, { align: 'right' });
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...GREY);
  doc.text(`Submitted ${t(formatDateTime(r.created_at))}`, W - M, y + 16, { align: 'right' });
  y += 20;
  doc.setFontSize(8).text(`${CLINIC.tagline} · ${CLINIC.initiative} · ${CLINIC.city}`, M, y);
  y += 3;
  doc.setDrawColor(...BROWN).setLineWidth(0.6).line(M, y, W - M, y);
  y += 7;

  const section = (title: string) => {
    ensure(16);
    doc.setFont('helvetica', 'bold').setFontSize(11).setTextColor(...BROWN).text(title, M, y);
    y += 5.5;
  };

  /** Fields in a grid of `cols` columns. */
  const fields = (items: [string, unknown][], cols = 3) => {
    const gap = 6;
    const colW = (CW - gap * (cols - 1)) / cols;
    for (let i = 0; i < items.length; i += cols) {
      const pair = items.slice(i, i + cols).map(([label, value]) => ({
        label,
        lines: doc.setFont('helvetica', 'normal').setFontSize(10).splitTextToSize(t(value), colW) as string[],
      }));
      const h = 4 + Math.max(...pair.map((p) => p.lines.length)) * 4.6 + 2.5;
      ensure(h);
      pair.forEach((p, j) => {
        const x = M + j * (colW + gap);
        doc.setFontSize(7.5).setTextColor(...GREY).text(p.label.toUpperCase(), x, y);
        doc.setFontSize(10).setTextColor(0).text(p.lines, x, y + 4.5);
        doc.setDrawColor(...RULE).setLineWidth(0.2).line(x, y + h - 1.5, x + colW, y + h - 1.5);
      });
      y += h + 1.5;
    }
    y += 3;
  };

  /** Wrapped paragraph; optional checkbox or list marker in front. */
  const para = (text: string, opts: { box?: boolean; marker?: string; bold?: boolean; size?: number } = {}) => {
    const size = opts.size ?? 9.5;
    const indent = opts.box !== undefined || opts.marker ? 6 : 0;
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal').setFontSize(size).setTextColor(0);
    const lines = doc.splitTextToSize(t(text), CW - indent) as string[];
    const h = lines.length * size * 0.45;
    ensure(h + 2);
    if (opts.box !== undefined) checkbox(M, y - 3, opts.box);
    if (opts.marker) doc.text(opts.marker, M + 1, y);
    doc.text(lines, M + indent, y);
    y += h + 1.8;
  };

  const checkbox = (x: number, top: number, on: boolean) => {
    doc.setDrawColor(0).setLineWidth(0.3).rect(x, top, 3.6, 3.6);
    if (on) {
      doc.setLineWidth(0.5).line(x + 0.7, top + 1.9, x + 1.5, top + 2.9).line(x + 1.5, top + 2.9, x + 3, top + 0.8);
    }
  };

  section('Personal information');
  fields([
    ['Full name', r.full_name],
    ['Date of birth / Age', `${formatDate(r.date_of_birth)} · ${r.age} years`],
    ['Gender', r.gender_self_description ? `${r.gender} (${r.gender_self_description})` : r.gender],
  ]);

  section('Contact information');
  fields([
    ['Mobile phone', r.mobile_phone],
    ['Email ID', r.email],
    ['Present address', `${r.present_address}, ${r.present_pincode}`],
    ['Permanent address', r.permanent_same_as_present ? 'Same as present address' : `${r.permanent_address}, ${r.permanent_pincode}`],
  ], 2);

  section('Personal background');
  fields([
    ['Marital status', r.marital_status],
    ['Educational level', r.educational_level],
    ['Occupation', r.occupation],
  ]);

  section('Emergency contact');
  fields([
    ['Name', r.emergency_contact_name],
    ['Relationship', r.emergency_contact_relationship],
    ['Contact number', r.emergency_contact_number],
  ]);

  section('Registration history & referral');
  fields([
    ['Registered at Kappiness before', r.previously_registered ? 'Yes' : 'No'],
    ['How they heard about Kappiness', referralLabel(r.referral_source, r.referral_other)],
  ]);

  section(consent.therapyTitle);
  para(`I, ${r.full_name}, ${consent.statement} I understand that:`, { box: r.psychological_consent });
  consent.understandings.forEach((u, i) => para(u, { marker: `${i + 1}.` }));
  y += 2;

  section('Permission for research or educational purposes');
  para(consent.research);
  ensure(8);
  checkbox(M, y - 3, r.research_permission);
  doc.setFont('helvetica', 'normal').setFontSize(9.5).text('Yes', M + 5.5, y);
  checkbox(M + 18, y - 3, !r.research_permission);
  doc.text('No', M + 23.5, y);
  y += 7;

  section('Session fees agreement');
  consent.fees.forEach((f) => para(f, { marker: '•' }));
  y += 1;
  para(consent.declaration, { bold: true });
  y += 3;

  fields([
    ['Consent given by', consentGivenBy(r)],
    ['Consent date', formatDate(r.consent_date)],
    ['Terms accepted', formatDateTime(r.terms_accepted_at)],
    ['Consent wording version', r.consent_version],
  ], 4);

  if (r.signature_method === 'drawn' && r.digital_signature?.startsWith('data:image')) {
    ensure(26);
    doc.setFontSize(7.5).setTextColor(...GREY).text('SIGNATURE', M, y);
    try {
      doc.addImage(r.digital_signature, 'PNG', M, y + 2, 60, 20);
    } catch {
      /* ignore a broken image */
    }
    y += 26;
  }

  // Footer on every page
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...RULE).setLineWidth(0.2).line(M, H - 12, W - M, H - 12);
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...GREY);
    doc.text(`Confidential. Contains personal and health-related information. ${CLINIC.name}, ${CLINIC.city}.`, M, H - 8);
    doc.text(`${r.registration_id} · Page ${p} of ${pages}`, W - M, H - 8, { align: 'right' });
  }

  doc.save(`Kappiness ${r.registration_id} ${r.full_name.replace(/[\\/:*?"<>|]/g, '')}.pdf`);
}
