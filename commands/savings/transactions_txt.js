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

    // 1. Parse argumen dengan mendukung tanda kutip untuk spasi
    const regex = /"([^"]+)"|(\S+)/g;
    const rawArgs = [];
    let match;
    const text = ctx.message.text;
    
    while ((match = regex.exec(text)) !== null) {
      rawArgs.push(match[1] || match[2]);
    }
    rawArgs.shift(); // Hapus nama command "/transactions_txt"

    // 2. CEK HELP COMMAND (Prioritas Tertinggi)
    if (rawArgs.length > 0 && ["-help", "help", "?", "-h"].includes(rawArgs[0].toLowerCase())) {
      const helpText = 
        `📖 *Panduan Penggunaan Command* \n\n` +
        `Command ini mengekspor data transaksi ke file \`.txt\` dengan opsi filter ketat.\n\n` +
        `🔹 *Format Dasar:*\n` +
        `/transactions_txt [Jenis] [Kategori] [Sub Kategori] [Deskripsi] [asc/desc]\`\n\n` +
        `🔹 *Keterangan:*\n` +
        `• Semua parameter filter bersifat *opsional*. Kosongkan = ambil semua data.\n` +
        `• Gunakan *tanda kutip (" ")* jika nilai mengandung spasi (contoh: "Bunga Bank").\n` +
        `• Tambahkan \`asc\` (terlama dulu) atau \`desc\` (terbaru dulu) di paling akhir. Default: \`asc\`.\n\n` +
        `🔹 *Contoh Penggunaan:*\n` +
        `1️⃣ Ambil semua data (default):\n   \`/transactions_txt\`\n` +
        `2️⃣ Ambil semua data, urutkan terbaru:\n   \`/transactions_txt desc\`\n` +
        `3️⃣ Filter spesifik dengan spasi:\n   \`/transactions_txt "Pemasukan" "Investasi" "Bunga Bank" "Bunga Seabank"\`\n` +
        `4️⃣ Filter spesifik + urutkan terbaru:\n   \`/transactions_txt "Pemasukan" "Investasi" "Bunga Bank" "Bunga Seabank" desc\`\n\n` +
        `⚠️ *Catatan:* Filter bersifat *Strict Exact Match*. File hanya akan dikirim jika ada data yang **persis sama** dengan kriteria.`;

      return ctx.reply(helpText, { parse_mode: "Markdown" });
    }

    let sortType = "asc";
    // Cek apakah argumen terakhir adalah asc/desc
    if (rawArgs.length > 0 && (rawArgs[rawArgs.length - 1].toLowerCase() === "asc" || rawArgs[rawArgs.length - 1].toLowerCase() === "desc")) {
      sortType = rawArgs.pop().toLowerCase();
    }

    // Ambil 4 parameter filter pertama
    const filterJenis = rawArgs[0] ? rawArgs[0].toLowerCase() : "";
    const filterKategori = rawArgs[1] ? rawArgs[1].toLowerCase() : "";
    const filterSubKategori = rawArgs[2] ? rawArgs[2].toLowerCase() : "";
    const filterDeskripsi = rawArgs[3] ? rawArgs[3].toLowerCase() : "";

    // 3. Fetch data
    const rows = await fetchTransactions();
    if (!rows.length) {
      return ctx.reply("📭 Belum ada transaksi dalam database.");
    }

    const totalColumns = 14; // A sampai N

    // 4. Sorting berdasarkan tanggal (index 12 = Dibuat pada)
    const orderedRows = [...rows].sort((a, b) => {
      const dateA = new Date(a[12] || 0).getTime();
      const dateB = new Date(b[12] || 0).getTime();
      return sortType === "desc" ? dateB - dateA : dateA - dateB;
    });

    // 5. Filtering STRICT (Exact Match)
    const filteredRows = orderedRows.filter(r => {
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

    // 6. Validasi: Jika tidak ada data yang cocok, JANGAN kirim file
    if (filteredRows.length === 0) {
      const criteria = [
        filterJenis ? `Jenis: "${filterJenis}"` : "",
        filterKategori ? `Kategori: "${filterKategori}"` : "",
        filterSubKategori ? `Sub Kategori: "${filterSubKategori}"` : "",
        filterDeskripsi ? `Deskripsi: "${filterDeskripsi}"` : ""
      ].filter(Boolean).join(", ");
      
      return ctx.reply(`❌ Tidak ada transaksi yang **persis** cocok dengan kriteria:\n${criteria || "Tidak ada filter yang diberikan"}`);
    }

    // 7. Siapkan info filter untuk ditampilkan
    const filterParts = [];
    if (filterJenis) filterParts.push(`Jenis: "${filterJenis}"`);
    if (filterKategori) filterParts.push(`Kategori: "${filterKategori}"`);
    if (filterSubKategori) filterParts.push(`Sub Kategori: "${filterSubKategori}"`);
    if (filterDeskripsi) filterParts.push(`Deskripsi: "${filterDeskripsi}"`);
    
    const filterInfo = {
      active: filterParts.length > 0,
      text: filterParts.join(" & ")
    };

    // 8. Generate teks lengkap
    const fullText = generateFullText(filteredRows, sortType, filterInfo, totalColumns);
    
    // 9. Kirim sebagai file .txt
    const buffer = Buffer.from(fullText, "utf-8");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `transaksi_strict_${timestamp}.txt`;
    
    await ctx.reply("📄 File transaksi sedang diproses...", {
      reply_to_message_id: ctx.msgId,
    });
    
    const sortLabel = sortType === "desc" ? "Terbaru dulu" : "Terlama dulu";
    const caption = `✅ File transaksi berhasil dibuat!\n📊 Dimensi: ${filteredRows.length} Baris (N) × ${totalColumns} Kolom (M)\n🔄 Urutan: ${sortLabel}\n🔍 Filter Strict: ${filterInfo.text}`;

    await ctx.replyWithDocument(
      new InputFile(buffer, filename),
      { caption }
    );
  }
};