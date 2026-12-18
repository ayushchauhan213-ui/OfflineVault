const crypto = require('crypto');
const pool = require('../config/db');
const { verifyOfflineSignature } = require('../utils/cryptoVerify');

const DUE_DAYS = Number(process.env.DUE_DAYS_DEFAULT || 7);

function addDaysSqlDate(days) {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  // Format as YYYY-MM-DD HH:MM:SS for MySQL DATETIME
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

async function getSummary(req, res) {
  try {
    const userId = req.session.userId;
    const [[user]] = await pool.query(
      `SELECT id, full_name, email, wallet_address, credit_limit, available_balance, due_amount, due_date
       FROM users WHERE id = ?`,
      [userId]
    );
    if (!user) {
      return res.status(404).json({ error: 'Wallet not found.' });
    }

    const [txs] = await pool.query(
      `SELECT * FROM transactions
       WHERE sender_address = ? OR receiver_address = ?
       ORDER BY created_at DESC LIMIT 50`,
      [user.wallet_address, user.wallet_address]
    );

    const [repayments] = await pool.query(
      `SELECT * FROM repayments
       WHERE user_id = ?
       ORDER BY created_at DESC LIMIT 20`,
      [userId]
    );

    const dueAmt = Number(user.due_amount);
    const isOverdue = Boolean(user.due_date && dueAmt > 0 && new Date(user.due_date) < new Date());

    return res.json({
      wallet: {
        wallet_address: user.wallet_address,
        credit_limit: Number(user.credit_limit),
        available_balance: Number(user.available_balance),
        due_amount: dueAmt,
        due_date: user.due_date,
        is_overdue: isOverdue,
        due_window_days: DUE_DAYS
      },
      transactions: txs,
      repayments
    });
  } catch (err) {
    console.error('Get summary error:', err);
    return res.status(500).json({ error: 'Failed to load wallet summary.' });
  }
}

/**
 * Online transfer using available credit balance.
 * Deducts amount from sender's available_balance, adds to sender's due_amount
 * (with a 7-day due date when first due is created), and credits receiver's available_balance.
 */
async function sendOnline(req, res) {
  const conn = await pool.getConnection();
  try {
    const { receiverAddress, amount, note } = req.body;
    const amt = Number(amount);

    if (!receiverAddress || !Number.isFinite(amt) || amt <= 0) {
      conn.release();
      return res.status(400).json({ error: 'Enter a valid receiver address and positive amount.' });
    }

    const cleanReceiver = String(receiverAddress).trim().toUpperCase();
    await conn.beginTransaction();

    const [[sender]] = await conn.query('SELECT * FROM users WHERE id = ? FOR UPDATE', [req.session.userId]);
    if (!sender) {
      await conn.rollback();
      conn.release();
      return res.status(404).json({ error: 'Sender account not found.' });
    }

    if (sender.wallet_address === cleanReceiver) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({ error: 'Cannot send to your own wallet address.' });
    }

    const [[receiver]] = await conn.query(
      'SELECT * FROM users WHERE wallet_address = ? FOR UPDATE',
      [cleanReceiver]
    );
    if (!receiver) {
      await conn.rollback();
      conn.release();
      return res.status(404).json({ error: 'Receiver wallet address not found.' });
    }

    const senderAvail = Number(sender.available_balance);
    const senderDue = Number(sender.due_amount);
    const isOverdue = Boolean(sender.due_date && senderDue > 0 && new Date(sender.due_date) < new Date());

    if (isOverdue) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({
        error: 'Your repayment due date has passed. Please repay your due amount first.'
      });
    }

    if (senderAvail < amt) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({
        error: `Insufficient available limit (${senderAvail.toFixed(2)} DEMO available).`
      });
    }

    const newSenderAvail = Number((senderAvail - amt).toFixed(2));
    const newSenderDue = Number((senderDue + amt).toFixed(2));
    const nextDueDate = sender.due_date ? sender.due_date : addDaysSqlDate(DUE_DAYS);

    await conn.query(
      `UPDATE users
       SET available_balance = ?, due_amount = ?, due_date = ?
       WHERE id = ?`,
      [newSenderAvail, newSenderDue, nextDueDate, sender.id]
    );

    const newReceiverAvail = Number((Number(receiver.available_balance) + amt).toFixed(2));
    await conn.query(
      'UPDATE users SET available_balance = ? WHERE id = ?',
      [newReceiverAvail, receiver.id]
    );

    const txUid = 'TX-ONL-' + crypto.randomUUID().slice(0, 8).toUpperCase();
    await conn.query(
      `INSERT INTO transactions
        (tx_uid, sender_user_id, sender_address, receiver_address, amount, note, mode, status, verified_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ONLINE', 'VERIFIED', NOW())`,
      [txUid, sender.id, sender.wallet_address, cleanReceiver, amt, String(note || '').trim()]
    );

    await conn.commit();
    conn.release();

    return res.json({
      message: `Sent ${amt.toFixed(2)} DEMO from credit limit. Due is now ${newSenderDue.toFixed(2)} DEMO.`,
      txUid,
      wallet: {
        available_balance: newSenderAvail,
        due_amount: newSenderDue,
        due_date: nextDueDate
      }
    });
  } catch (err) {
    await conn.rollback();
    conn.release();
    console.error('Send online error:', err);
    return res.status(500).json({ error: 'Online transfer failed.' });
  }
}

/**
 * Repay due amount back into the user's credit wallet.
 * Reduces due_amount and restores available_balance up to credit_limit.
 * Clears due_date once due_amount reaches 0.
 */
async function repayDue(req, res) {
  const conn = await pool.getConnection();
  try {
    const { amount } = req.body;
    const repayAmt = Number(amount);

    if (!Number.isFinite(repayAmt) || repayAmt <= 0) {
      conn.release();
      return res.status(400).json({ error: 'Enter a valid repayment amount greater than 0.' });
    }

    await conn.beginTransaction();

    const [[user]] = await conn.query('SELECT * FROM users WHERE id = ? FOR UPDATE', [req.session.userId]);
    if (!user) {
      await conn.rollback();
      conn.release();
      return res.status(404).json({ error: 'User not found.' });
    }

    const currentDue = Number(user.due_amount);
    const currentAvail = Number(user.available_balance);
    const creditLimit = Number(user.credit_limit);

    if (currentDue <= 0) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({ error: 'You have 0.00 DEMO due right now.' });
    }

    if (repayAmt > currentDue + 0.001) {
      await conn.rollback();
      conn.release();
      return res.status(400).json({
        error: `Repayment amount (${repayAmt.toFixed(2)}) cannot exceed current due (${currentDue.toFixed(2)} DEMO).`
      });
    }

    const actualRepay = Math.min(repayAmt, currentDue);
    const newDue = Number(Math.max(0, currentDue - actualRepay).toFixed(2));
    const newAvail = Number(Math.min(creditLimit, currentAvail + actualRepay).toFixed(2));
    const newDueDate = newDue <= 0 ? null : user.due_date;

    await conn.query(
      `UPDATE users
       SET due_amount = ?, available_balance = ?, due_date = ?
       WHERE id = ?`,
      [newDue, newAvail, newDueDate, user.id]
    );

    await conn.query(
      `INSERT INTO repayments
        (user_id, wallet_address, repaid_amount, due_before, due_after, available_before, available_after)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [user.id, user.wallet_address, actualRepay, currentDue, newDue, currentAvail, newAvail]
    );

    const txUid = 'TX-REP-' + crypto.randomUUID().slice(0, 8).toUpperCase();
    await conn.query(
      `INSERT INTO transactions
        (tx_uid, sender_user_id, sender_address, receiver_address, amount, note, mode, status, verified_at)
       VALUES (?, ?, ?, ?, ?, 'Credit due repayment', 'REPAY', 'VERIFIED', NOW())`,
      [txUid, user.id, user.wallet_address, user.wallet_address, actualRepay]
    );

    await conn.commit();
    conn.release();

    return res.json({
      message: `Repaid ${actualRepay.toFixed(2)} DEMO. Remaining due: ${newDue.toFixed(2)} DEMO, Available limit: ${newAvail.toFixed(2)} DEMO.`,
      txUid,
      wallet: {
        credit_limit: creditLimit,
        available_balance: newAvail,
        due_amount: newDue,
        due_date: newDueDate
      }
    });
  } catch (err) {
    await conn.rollback();
    conn.release();
    console.error('Repay due error:', err);
    return res.status(500).json({ error: 'Failed to process repayment.' });
  }
}

/**
 * Syncs offline signed QR transactions from client queue.
 * - Verifies ECDSA signature against sender's registered public key
 * - Prevents duplicate txUid replay
 * - Deducts from sender's available_balance & increases sender's due_amount (sets 7-day due_date)
 * - Credits receiver's available_balance when receiver is in database
 */
async function syncOfflineBatch(req, res) {
  const conn = await pool.getConnection();
  try {
    const { items } = req.body;
    if (!Array.isArray(items) || items.length === 0) {
      conn.release();
      return res.status(400).json({ error: 'No offline items provided to sync.' });
    }

    const results = [];

    for (const item of items) {
      const txUid = item.txUid;
      const payloadString = item.payloadString;
      const signatureB64 = item.signatureB64;

      if (!txUid || !payloadString || !signatureB64) {
        results.push({ txUid: txUid || 'UNKNOWN', status: 'REJECTED', reason: 'Missing payload or signature.' });
        continue;
      }

      let parsed;
      try {
        parsed = JSON.parse(payloadString);
      } catch {
        results.push({ txUid, status: 'REJECTED', reason: 'Malformed payloadString JSON.' });
        continue;
      }

      const amount = Number(parsed.amount);
      const senderAddr = String(parsed.senderAddress || '').trim().toUpperCase();
      const receiverAddr = String(parsed.receiverAddress || '').trim().toUpperCase();
      const note = String(parsed.note || '').trim();

      if (!Number.isFinite(amount) || amount <= 0 || !senderAddr || !receiverAddr) {
        results.push({ txUid, status: 'REJECTED', reason: 'Invalid amount or wallet addresses.' });
        continue;
      }

      await conn.beginTransaction();
      try {
        const [[existingTx]] = await conn.query(
          'SELECT id, status FROM transactions WHERE tx_uid = ? FOR UPDATE',
          [txUid]
        );
        if (existingTx) {
          await conn.rollback();
          results.push({
            txUid,
            status: existingTx.status === 'VERIFIED' ? 'VERIFIED' : 'REJECTED',
            reason: 'Transaction already processed (duplicate prevented).'
          });
          continue;
        }

        const [[sender]] = await conn.query(
          'SELECT * FROM users WHERE wallet_address = ? FOR UPDATE',
          [senderAddr]
        );
        if (!sender) {
          await conn.query(
            `INSERT INTO transactions
              (tx_uid, sender_address, receiver_address, amount, note, mode, status, payload_string, signature_b64, reject_reason)
             VALUES (?, ?, ?, ?, ?, 'OFFLINE_QR', 'REJECTED', ?, ?, 'Sender wallet not found')`,
            [txUid, senderAddr, receiverAddr, amount, note, payloadString, signatureB64]
          );
          await conn.commit();
          results.push({ txUid, status: 'REJECTED', reason: 'Sender wallet not found.' });
          continue;
        }

        const sigValid = verifyOfflineSignature(payloadString, signatureB64, sender.public_key_jwk);
        if (!sigValid) {
          await conn.query(
            `INSERT INTO transactions
              (tx_uid, sender_user_id, sender_address, receiver_address, amount, note, mode, status, payload_string, signature_b64, reject_reason)
             VALUES (?, ?, ?, ?, ?, ?, 'OFFLINE_QR', 'REJECTED', ?, ?, 'Invalid cryptographic signature')`,
            [txUid, sender.id, senderAddr, receiverAddr, amount, note, payloadString, signatureB64]
          );
          await conn.commit();
          results.push({ txUid, status: 'REJECTED', reason: 'Invalid cryptographic signature.' });
          continue;
        }

        const senderAvail = Number(sender.available_balance);
        const senderDue = Number(sender.due_amount);
        const isOverdue = Boolean(sender.due_date && senderDue > 0 && new Date(sender.due_date) < new Date());

        if (isOverdue) {
          await conn.query(
            `INSERT INTO transactions
              (tx_uid, sender_user_id, sender_address, receiver_address, amount, note, mode, status, payload_string, signature_b64, reject_reason)
             VALUES (?, ?, ?, ?, ?, ?, 'OFFLINE_QR', 'REJECTED', ?, ?, 'Sender due date overdue')`,
            [txUid, sender.id, senderAddr, receiverAddr, amount, note, payloadString, signatureB64]
          );
          await conn.commit();
          results.push({ txUid, status: 'REJECTED', reason: 'Sender due date overdue.' });
          continue;
        }

        if (senderAvail < amount) {
          await conn.query(
            `INSERT INTO transactions
              (tx_uid, sender_user_id, sender_address, receiver_address, amount, note, mode, status, payload_string, signature_b64, reject_reason)
             VALUES (?, ?, ?, ?, ?, ?, 'OFFLINE_QR', 'REJECTED', ?, ?, 'Insufficient sender available credit limit')`,
            [txUid, sender.id, senderAddr, receiverAddr, amount, note, payloadString, signatureB64]
          );
          await conn.commit();
          results.push({ txUid, status: 'REJECTED', reason: 'Insufficient sender available credit limit.' });
          continue;
        }

        const newSenderAvail = Number((senderAvail - amount).toFixed(2));
        const newSenderDue = Number((senderDue + amount).toFixed(2));
        const nextDueDate = sender.due_date ? sender.due_date : addDaysSqlDate(DUE_DAYS);

        await conn.query(
          `UPDATE users
           SET available_balance = ?, due_amount = ?, due_date = ?
           WHERE id = ?`,
          [newSenderAvail, newSenderDue, nextDueDate, sender.id]
        );

        const [[receiver]] = await conn.query(
          'SELECT * FROM users WHERE wallet_address = ? FOR UPDATE',
          [receiverAddr]
        );
        if (receiver) {
          const newReceiverAvail = Number((Number(receiver.available_balance) + amount).toFixed(2));
          await conn.query(
            'UPDATE users SET available_balance = ? WHERE id = ?',
            [newReceiverAvail, receiver.id]
          );
        }

        await conn.query(
          `INSERT INTO transactions
            (tx_uid, sender_user_id, sender_address, receiver_address, amount, note, mode, status, payload_string, signature_b64, verified_at)
           VALUES (?, ?, ?, ?, ?, ?, 'OFFLINE_QR', 'VERIFIED', ?, ?, NOW())`,
          [txUid, sender.id, senderAddr, receiverAddr, amount, note, payloadString, signatureB64]
        );

        await conn.commit();
        results.push({
          txUid,
          status: 'VERIFIED',
          reason: 'Verified & settled into credit ledger.'
        });
      } catch (innerErr) {
        await conn.rollback();
        console.error('Sync item error:', innerErr);
        results.push({ txUid, status: 'REJECTED', reason: 'Database error during sync.' });
      }
    }

    conn.release();
    return res.json({ results });
  } catch (err) {
    conn.release();
    console.error('Sync batch error:', err);
    return res.status(500).json({ error: 'Offline sync failed.' });
  }
}

module.exports = { getSummary, sendOnline, repayDue, syncOfflineBatch };
