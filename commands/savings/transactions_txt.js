import { google } from "googleapis";
import { InputFile } from "grammy";
import { Buffer } from "buffer";

/* =========================
   GOOGLE SHEETS
========================= */
function sheetsClient() {
  const auth = new google.auth.GoogleAuth({
    credentials: {
      type: "service_account",
      project_id: process.env.GOOGLE_PROJECT_ID,
      client_email: process.env.GOOGLE_CLIENT_EMAIL,
      private_key: process.env.GOOGLE_PRIVATE_KEY.replace(/\\n/g, "\n"),
    },
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

async function fetchTransactions() {
  const sheets = sheetsClient();
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: process.env.SPREADSHEET_ID,
    range: "Sheet1!A2:N", // 14 Kolom (A sampai N)
  });
  return res.data.values || [];
}

/* =========================
   UTIL
========================= */
const formatNumber = (n) => 
  new Intl.NumberFormat("id-ID").format(Number(n) || 0);

const formatDate = (iso) => {
  if (!iso) return "-";
  return new Date(iso).toLocaleString("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// Fungsi: Mendapatkan string tanggal YYYY-MM-DD dalam timezone Asia/Jakarta (WIB)
const getJakartaDateString = (iso) => {
  if (!iso) return null;
  const date = new Date(iso);
  const utc = date.getTime() + (date.getTimezoneOffset() * 60000);
  const jakartaDate = new Date(utc + (3600000 * 7));
  return jakartaDate.toISOString().split("T")[0];
};

const getHeaderIcon = (jenis) => {
  switch (jenis) {
    case "Pemasukan": return "🟢";
    case "Pengeluaran": return "🔴";
    case "Initial": return "🔵";
    default: return "⚪";
  }
};

/* =========================
   GENERATE FULL TEXT
========================= */
function generateFullText(rows, sortType, filterInfo, totalColumns) {
  let text = `📒 DAFTAR TRANSAKSI (${sortType.toUpperCase()})\n`;
  text += `📊 Dimensi Tabel: ${rows.length} Baris (N) × ${totalColumns} Kolom (M)\n`;
  
  if (filterInfo.active) {
    text += `🔍 Filter Strict (Exact Match): ${filterInfo.text}\n`;
  }
  
  text += `Tanggal Ekspor: ${formatDate(new Date().toISOString())}\n\n`;
  
  rows.forEach((r, i) => {
    const [
      jenis, kategori, subKategori, deskripsi, jumlah, mataUang, 
      akun, metode, saldoSebelum, saldoSesudah, tag, catatan, dibuatPada
    ] = r;

    const headerIcon = getHeaderIcon(jenis);
    const nomor = sortType === "desc" ? rows.length - i : i + 1;

    text += 
      `===== TRANSAKSI #${nomor} =====\n` +
      `${headerIcon} ${jenis} | ${akun} | ${metode}\n` +
      `${kategori} › ${subKategori}\n` +
      `Deskripsi: ${deskripsi}\n` +
      `Catatan: ${catatan || "-"}\n` +
      `Jumlah: ${mataUang}${formatNumber(jumlah)}\n` +
      `Saldo: ${formatNumber(saldoSebelum)} → ${formatNumber(saldoSesudah)}\n` +
      `Tag: ${tag || "-"}\n` +
      `Waktu: ${formatDate(dibuatPada)}\n\n`;
  });
  
  return text;
}

/* =========================
   COMMAND UNTUK GRAMMY
========================= */
export default {
  name: "transactions_txt",
  
  async execute(ctx) {
    if (ctx.from?.id !== Number(process.env.OWNER_ID)) {
      return ctx.reply("❌ Anda tidak memiliki izin untuk menggunakan command ini.");
    }

    // 1. Parse argumen (mendukung tanda kutip untuk spasi)
    const regex = /"([^"]+)"|(\S+)/g;
    const rawArgs = [];
    let match;
    const text = ctx.message.text;
    
    while ((match = regex.exec(text)) !== null) {
      rawArgs.push(match[1] || match[2]);
    }
    rawArgs.shift(); // Hapus nama command "/transactions_txt"

    // 2. CEK HELP COMMAND
    if (rawArgs.length > 0 && ["-help", "help", "?", "-h"].includes(rawArgs[0].toLowerCase())) {
      const helpText = 
`📖 *Panduan Penggunaan Command*

Command ini mengekspor data transaksi ke file \`.txt\` atau melakukan pengecekan tanggal.

🔹 *Format Dasar:*
\`/transactions_txt [Jenis] [Kategori] [Sub Kategori] [Deskripsi] [asc/desc]\`

🔹 *Mode Pengecekan Tanggal (-check):*
\`/transactions_txt -check [Jenis] [Kategori] [Sub Kategori] [Deskripsi]\`
*(Jika filter tidak diisi, otomatis mengecek: "Pemasukan" "Investasi" "Bunga Bank" "Bunga Seabank")*

🔹 *Keterangan:*
• Gunakan *tanda kutip (" ")* jika nilai mengandung spasi.
• Tambahkan \`asc\` atau \`desc\` di paling akhir untuk mode ekspor biasa.
• Mode \`-check\` akan memberikan 🟢 (Normal/Berurutan) atau 🔴 (Terlewat/Skip) dalam file .txt.

🔹 *Contoh:*
\`/transactions_txt -check\`
\`/transactions_txt -check "Pemasukan" "Investasi" "Bunga Bank" "Bunga Seabank"\``;

      return ctx.reply(helpText, { parse_mode: "Markdown" });
    }

    // 3. CEK MODE -CHECK
    const isCheckMode = rawArgs.length > 0 && rawArgs[0].toLowerCase() === "-check";
    
    let filters = [];
    let sortType = "asc";

    if (isCheckMode) {
      rawArgs.shift(); // Hapus flag -check
      if (rawArgs.length === 0) {
        // DEFAULT FILTER: Mulai dari tanggal 2 (karena tanggal 1 adalah Initial)
        filters = ["pemasukan", "investasi", "bunga bank", "bunga seabank"];
      } else {
        filters = rawArgs.map(f => f.toLowerCase());
      }
    } else {
      // Mode Ekspor Biasa
      if (rawArgs.length > 0 && (rawArgs[rawArgs.length - 1].toLowerCase() === "asc" || rawArgs[rawArgs.length - 1].toLowerCase() === "desc")) {
        sortType = rawArgs.pop().toLowerCase();
      }
      filters = rawArgs.map(f => f.toLowerCase());
    }

    const filterJenis = filters[0] || "";
    const filterKategori = filters[1] || "";
    const filterSubKategori = filters[2] || "";
    const filterDeskripsi = filters[3] || "";

    // 4. Fetch data
    const rows = await fetchTransactions();
    if (!rows.length) {
      return ctx.reply("📭 Belum ada transaksi dalam database.");
    }

    const totalColumns = 14;

    // 5. Filtering STRICT (Exact Match)
    const filteredRows = rows.filter(r => {
      const jenis = (r[0] || "").toLowerCase();
      const kategori = (r[1] || "").toLowerCase();
      const subKategori = (r[2] || "").toLowerCase();
      const deskripsi = (r[3] || "").toLowerCase();

      const matchJenis = filterJenis ? jenis === filterJenis : true;
      const matchKategori = filterKategori ? kategori === filterKategori : true;
      const matchSubKategori = filterSubKategori ? subKategori === filterSubKategori : true;
      const matchDeskripsi = filterDeskripsi ? deskripsi === filterDeskripsi : true;

      return matchJenis && matchKategori && matchSubKategori && matchDeskripsi;
    });

    if (filteredRows.length === 0) {
      return ctx.reply(`❌ Tidak ada transaksi yang **persis** cocok dengan filter yang diberikan.`);
    }

    // ============================
    // LOGIKA KHUSUS MODE -CHECK (FILE .TXT)
    // ============================
    if (isCheckMode) {
      const dateStrings = filteredRows
        .map(r => getJakartaDateString(r[12])) // Index 12 = Dibuat Pada
        .filter(d => d !== null)
        .sort();

      // Hapus duplikat tanggal (jika ada >1 transaksi di hari yang sama)
      const uniqueDates = [...new Set(dateStrings)];

      if (uniqueDates.length === 0) {
        return ctx.reply("❌ Tidak ada data tanggal yang valid untuk dicek.");
      }

      let checkResult = [];
      let skippedDaysTotal = 0;
      
      // Titik awal dimulai dari tanggal pertama yang DITEMUKAN (misal: 2026-01-02)
      // Ini otomatis mengabaikan tanggal 1 (Initial) karena tidak masuk filter "Bunga Seabank"
      let expectedDate = new Date(uniqueDates[0] + "T00:00:00+07:00");

      for (let i = 0; i < uniqueDates.length; i++) {
        const currentStr = uniqueDates[i];
        const currentDate = new Date(currentStr + "T00:00:00+07:00");
        const expectedStr = expectedDate.toISOString().split("T")[0];

        if (currentStr === expectedStr) {
          checkResult.push(`🟢 ${currentStr} (Normal)`);
        } else {
          const diffTime = currentDate.getTime() - expectedDate.getTime();
          const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
          skippedDaysTotal += diffDays;
          checkResult.push(`🔴 ${currentStr} (Terlewat ${diffDays} hari! Seharusnya: ${expectedStr})`);
        }

        // Set harapan untuk iterasi berikutnya: tanggal saat ini + 1 hari
        expectedDate = new Date(currentDate);
        expectedDate.setDate(expectedDate.getDate() + 1);
      }

      // Format label filter yang rapi
      const activeFilters = [];
      if (filterJenis) activeFilters.push(`"${filterJenis}"`);
      if (filterKategori) activeFilters.push(`"${filterKategori}"`);
      if (filterSubKategori) activeFilters.push(`"${filterSubKategori}"`);
      if (filterDeskripsi) activeFilters.push(`"${filterDeskripsi}"`);
      
      const filterLabel = activeFilters.length > 0 ? activeFilters.join(" ") : "Default (Bunga Seabank)";

      // Buat isi file .txt
      let reportText = `📅 LAPORAN KONTINUITAS TANGGAL\n\n`;
      reportText += `🔍 Filter: ${filterLabel}\n`;
      reportText += `📊 Total Data Ditemukan: ${filteredRows.length} transaksi\n`;
      reportText += `📆 Total Hari Unik Tercatat: ${uniqueDates.length} hari\n`;
      reportText += `⚠️ Total Hari Terlewat (Skip): ${skippedDaysTotal} hari\n\n`;
      reportText += `Rincian Urutan Tanggal:\n`;
      reportText += checkResult.join("\n");

      // Kirim sebagai file .txt (Menghindari error "message is too long")
      const buffer = Buffer.from(reportText, "utf-8");
      const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
      const filename = `cek_kontinuitas_${timestamp}.txt`;
      
      await ctx.reply("📄 Laporan kontinuitas tanggal sedang diproses...", {
        reply_to_message_id: ctx.msgId,
      });
      
      await ctx.replyWithDocument(
        new InputFile(buffer, filename),
        { 
          caption: `✅ Laporan kontinuitas tanggal berhasil dibuat!\n📆 Total Hari: ${uniqueDates.length}\n⚠️ Total Skip: ${skippedDaysTotal} hari` 
        }
      );
      
      return; // Stop execution, jangan lanjut ke mode ekspor biasa
    }

    // ============================
    // LOGIKA MODE EKSPOR .TXT (ASLI)
    // ============================
    const orderedRows = [...filteredRows].sort((a, b) => {
      const dateA = new Date(a[12] || 0).getTime();
      const dateB = new Date(b[12] || 0).getTime();
      return sortType === "desc" ? dateB - dateA : dateA - dateB;
    });

    const filterParts = [];
    if (filterJenis) filterParts.push(`Jenis: "${filterJenis}"`);
    if (filterKategori) filterParts.push(`Kategori: "${filterKategori}"`);
    if (filterSubKategori) filterParts.push(`Sub Kategori: "${filterSubKategori}"`);
    if (filterDeskripsi) filterParts.push(`Deskripsi: "${filterDeskripsi}"`);
    
    const filterInfo = {
      active: filterParts.length > 0,
      text: filterParts.join(" & ")
    };

    const fullText = generateFullText(orderedRows, sortType, filterInfo, totalColumns);
    
    const buf = Buffer.from(fullText, "utf-8");
    const timestampExp = new Date().toISOString().replace(/[:.]/g, "-");
    const filenameExp = `transaksi_strict_${timestampExp}.txt`;
    
    await ctx.reply("📄 File transaksi sedang diproses...", {
      reply_to_message_id: ctx.msgId,
    });
    
    const sortLabel = sortType === "desc" ? "Terbaru dulu" : "Terlama dulu";
    const captionExp = `✅ File transaksi berhasil dibuat!\n📊 Dimensi: ${orderedRows.length} Baris (N) × ${totalColumns} Kolom (M)\n🔄 Urutan: ${sortLabel}\n🔍 Filter: ${filterInfo.text || "Semua Data"}`;

    await ctx.replyWithDocument(
      new InputFile(buf, filenameExp),
      { caption: captionExp }
    );
  }
};