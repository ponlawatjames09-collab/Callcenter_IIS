import { DRIVE_CONFIG, SHEET_CONFIG, submitRepairRequest } from '../lib/sheets.js';

export default async function handler(req, res) {
  if (req.method === 'GET') {
    return res.status(200).json({
      status: 'ok',
      spreadsheetId: SHEET_CONFIG.spreadsheetId,
      spreadsheetName: SHEET_CONFIG.spreadsheetName,
      sheetName: SHEET_CONFIG.sheetName,
      driveFolderId: DRIVE_CONFIG.folderId,
      driveFolderName: DRIVE_CONFIG.folderName,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({
      status: 'error',
      message: 'Method Not Allowed',
    });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const result = await submitRepairRequest(body);
    return res.status(200).json(result);
  } catch (err) {
    const statusCode = err.statusCode || 500;
    return res.status(statusCode).json({
      status: 'error',
      message: err.message || 'ไม่สามารถบันทึกข้อมูลได้ กรุณาลองใหม่อีกครั้ง',
    });
  }
}
