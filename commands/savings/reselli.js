import { google } from "googleapis";

/* =========================
   GOOGLE SHEETS CLIENT
========================= */
function sheetsClient() {
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, "\n");
  if (!process.env.GOOGLE_CLIENT_EMAIL || !privateKey) {
    throw new Error("Kredensial Google Sheets (CLIENT_EMAIL / PRIVATE_KEY) tidak lengkap di .env");
  }
  const auth = new google.auth.GoogleAuth({
    credentials: {
      client_email: process.env.GOOGLE_CLIENT_EMAIL,
      private_key: privateKey,
    },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

async function fetchAllRows() {
  if (!process.env.SPREADSHEET_ID) throw new Error("SPREADSHEET_ID tidak ditemukan di .env");
  const sheets = sheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: process.env.SPREADSHEET_ID,
    range: "Sheet1!A2:N",
  });
  return res.data.values || [];
}

/* =========================
   UTIL
========================= */
const formatToShort = (n) => {
  const num = Number(n);
  if (Number.isNaN(num)) return "0";
  if (num >= 1000000) {
    const val = (num / 1000000).toString().replace('.', ',');
    return val.replace(/,0$/, '') + 'jt';
  }
  if (num >= 1000) {
    const val = (num / 1000).toString().replace('.', ',');
    return val.replace(/,0$/, '') + 'K';
  }
  return String(num);
};

// Normalisasi SUPER KUAT: menangani huruf besar/kecil, spasi ganda, dan hidden characters (\u00A0, \u200B, dll)
const normalize = (val) => String(val || "").toLowerCase().replace(/[\s\u00A0\u200B\u200C\u200D\uFEFF]+/g, " ").trim();

/* =========================
   COMMAND
========================= */
export default {
  name: "reselli",

  async execute(ctx) {
    console.log("🚀 [RESELLI] Command diterima.");
    try {
      const ownerId = String(process.env.OWNER_ID).replace(/['"]+/g, '');
      if (String(ctx.from?.id) !== ownerId) {
        return ctx.reply("⛔ Akses ditolak. Hanya owner yang dapat menggunakan perintah ini.");
      }

      const args = (ctx.message?.text || "").split(/\s+/);
      const targetDate = args[1];

      if (!targetDate) {
        return ctx.reply("⚠️ Format salah. Gunakan: `/reselli <YYYY-MM-DD>`\nContoh: `/reselli 2026-09-17`", { parse_mode: "Markdown" });
      }

      console.log(`🔄 [RESELLI] Mencari transaksi untuk tanggal: ${targetDate}`);
      const allRows = await fetchAllRows();

      // PERBAIKAN: Normalisasi data PENTING langsung saat memfilter tanggal
      const dateRows = allRows
        .map((r, idx) => {
          if (!r || !r[12]) return null;
          const rowDateStr = r[12].split('T')[0];
          if (rowDateStr !== targetDate) return null;

          return {
            idx,
            row: r,
            // Simpan versi normal untuk memudahkan pencocokan
            nJenis: normalize(r[0]),
            nKategori: normalize(r[1]),
            nSubKategori: normalize(r[2]),
            nDesc: normalize(r[3] || `__nonedesc_${idx}`),
            time: new Date(r[12]).getTime()
          };
        })
        .filter(item => item !== null);

      if (dateRows.length === 0) {
        return ctx.reply(`❌ Tidak ditemukan transaksi apa pun untuk tanggal: ${targetDate}`);
      }

      const processedIdx = new Set();
      const entries = [];

      // PERBAIKAN: Kelompokkan berdasarkan nDesc yang sudah dinormalisasi
      const byDesc = {};
      for (const item of dateRows) {
        if (!byDesc[item.nDesc]) byDesc[item.nDesc] = [];
        byDesc[item.nDesc].push(item);
      }

      // 1. Handle Pasangan Selli
      for (const desc in byDesc) {
        const group = byDesc[desc];
        // PERBAIKAN: Gunakan nJenis, nKategori, nSubKategori yang sudah dinormalisasi
        const pengeluaran = group.find(i => i.nJenis === 'pengeluaran' && i.nKategori === 'usaha' && i.nSubKategori === 'penjualan');
        const pemasukan = group.find(i => i.nJenis === 'pemasukan' && i.nKategori === 'usaha' && i.nSubKategori === 'penjualan');

        if (pengeluaran && pemasukan) {
          const akunKeluar = (pengeluaran.row[6] || "TidakDiketahui").trim();
          const akunMasuk = (pemasukan.row[6] || "TidakDiketahui").trim();
          const jmlKeluar = formatToShort(pengeluaran.row[4]);
          const jmlMasuk = formatToShort(pemasukan.row[4]);
          const cleanDesc = desc.replace(/\|/g, "-").replace(/"/g, "'");
          
          entries.push({
            time: pemasukan.time,
            command: `/selli ${akunKeluar} ${akunMasuk} ${jmlKeluar} ${jmlMasuk} -desc "${cleanDesc}"`
          });
          processedIdx.add(pengeluaran.idx);
          processedIdx.add(pemasukan.idx);
          console.log(`✅ [SELLI] Berhasil memasangkan idx ${pengeluaran.idx} & ${pemasukan.idx} (desc: ${desc})`);
        }
      }

      // 2. Handle Pasangan Transfer Antar Akun
      for (const desc in byDesc) {
        const group = byDesc[desc];
        const pengeluaranTransfer = group.find(i => i.nJenis === 'pengeluaran' && i.nKategori === 'transfer' && i.nSubKategori === 'antar akun');
        const pemasukanTransfer = group.find(i => i.nJenis === 'pemasukan' && i.nKategori === 'transfer' && i.nSubKategori === 'antar akun');

        if (pengeluaranTransfer && pemasukanTransfer) {
          const akunAsal = (pengeluaranTransfer.row[6] || "TidakDiketahui").trim();
          const akunTujuan = (pemasukanTransfer.row[6] || "TidakDiketahui").trim();
          
          const jumlahKirim = (pengeluaranTransfer.row[4] || "0").trim();
          const jumlahTerima = (pemasukanTransfer.row[4] || "0").trim();
          
          const rawDesc = (pengeluaranTransfer.row[3] || "").trim();
          const cleanDesc = rawDesc.replace(/\|/g, "-").replace(/"/g, "'");
          const defaultDesc = `Transfer ${akunAsal} ke ${akunTujuan}`;
          const finalDesc = (cleanDesc && cleanDesc !== defaultDesc) ? cleanDesc : defaultDesc;

          let command = `/transferi ${akunAsal} ${akunTujuan} ${jumlahKirim}`;
          if (jumlahKirim !== jumlahTerima) {
            command += ` ${jumlahTerima}`;
          }
          command += ` -desc "${finalDesc}"`;

          entries.push({ time: pemasukanTransfer.time, command });
          
          processedIdx.add(pengeluaranTransfer.idx);
          processedIdx.add(pemasukanTransfer.idx);
          console.log(`✅ [TRANSFER] Berhasil memasangkan idx ${pengeluaranTransfer.idx} & ${pemasukanTransfer.idx} (desc: ${desc})`);
        }
      }

      // 3. Handle Transaksi Biasa (addbalancei)
      for (const item of dateRows) {
        if (processedIdx.has(item.idx)) continue;
        const row = item.row;
        
        // DEBUG LOG yang lebih baik: Tampilkan data mentah DAN data normal
        console.log(`⚠️ [DEBUG] Baris idx ${item.idx} TIDAK terpasangkan. Data:`, {
          mentah: { jenis: row[0], kategori: row[1], sub: row[2], desc: row[3] },
          normal: { jenis: item.nJenis, kategori: item.nKategori, sub: item.nSubKategori, desc: item.nDesc }
        });

        const jenisOut = (row[0] || 'Pemasukan').trim();
        const kategoriOut = (row[1] || 'Lainnya').trim();
        const subKategoriOut = (row[2] || 'Lainnya').trim();
        const descOut = (row[3] || 'Tanpa Deskripsi').trim().replace(/\|/g, "-");
        const jumlah = (row[4] || '0').trim();
        const akun = (row[6] || 'TidakDiketahui').trim();
        const metode = (row[7] || 'Transfer').trim();
        const tag = (row[10] !== undefined && String(row[10]).trim() !== "") ? String(row[10]).trim() : "-";
        const catatan = (row[11] !== undefined && String(row[11]).trim() !== "") ? String(row[11]).trim() : "-";

        if (jenisOut === 'Pemasukan' || jenisOut === 'Pengeluaran') {
          entries.push({ 
            time: item.time, 
            command: `/addbalancei ${jenisOut}|${kategoriOut}|${subKategoriOut}|${descOut}|${jumlah}|${akun}|${metode}|${tag}|${catatan}` 
          });
        }
      }

      // 4. Urutkan SEMUA berdasarkan waktu (kronologis)
      entries.sort((a, b) => a.time - b.time);

      // 5. Format Output dengan CHUNKING
      const MAX_LENGTH = 4000;
      const messagesToSend = [];
      let currentMessage = `📅 **Transaksi pada: ${targetDate}**\n\n`;

      for (const e of entries) {
        const line = `\`${e.command}\`\n`;
        if ((currentMessage + line).length > MAX_LENGTH) {
          messagesToSend.push(currentMessage.trim());
          currentMessage = `📅 **Transaksi pada: ${targetDate} (Lanjutan)**\n\n` + line;
        } else {
          currentMessage += line;
        }
      }
      
      if (currentMessage.trim().length > 30) {
        messagesToSend.push(currentMessage.trim());
      }

      // 6. Kirim semua chunk pesan secara berurutan
      for (const msg of messagesToSend) {
        await ctx.reply(msg, { parse_mode: "Markdown" });
        if (messagesToSend.length > 1) {
          await new Promise(resolve => setTimeout(resolve, 300));
        }
      }

    } catch (error) {
      console.error("💥 [RESELLI] CRASH:", error);
      ctx.reply(`❌ Terjadi kesalahan sistem: ${error.message}`).catch(console.error);
    }
  },
};