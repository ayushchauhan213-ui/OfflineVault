const express = require('express');
const router = express.Router();
const { getSummary, sendOnline, repayDue, syncOfflineBatch } = require('../controllers/walletController');
const { requireAuth } = require('../middleware/auth');

router.get('/summary', requireAuth, getSummary);
router.post('/send-online', requireAuth, sendOnline);
router.post('/repay', requireAuth, repayDue);
router.post('/sync-offline', requireAuth, syncOfflineBatch);

module.exports = router;
