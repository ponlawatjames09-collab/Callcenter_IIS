import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { DRIVE_CONFIG, SHEET_CONFIG, submitRepairRequest } from './lib/sheets.js';

try {
  process.loadEnvFile?.();
} catch {
  // .env เป็นทางเลือก (บน Vercel ใช้ Environment Variables โดยตรง)
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '10mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(__dirname));

app.get('/api/submit', (req, res) => {
  res.status(200).json({
    status: 'ok',
    spreadsheetId: SHEET_CONFIG.spreadsheetId,
    spreadsheetName: SHEET_CONFIG.spreadsheetName,
    sheetName: SHEET_CONFIG.sheetName,
    driveFolderId: DRIVE_CONFIG.folderId,
    driveFolderName: DRIVE_CONFIG.folderName,
  });
});

app.post('/api/submit', async (req, res) => {
  try {
    const result = await submitRepairRequest(req.body);
    res.status(200).json(result);
  } catch (err) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({
      status: 'error',
      message: err.message || 'ไม่สามารถบันทึกข้อมูลได้ กรุณาลองใหม่อีกครั้ง',
    });
  }
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

if (!process.env.VERCEL) {
  app.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });
}

export default app;
