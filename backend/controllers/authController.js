const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const pool = require('../config/db');

function generateWalletAddress() {
  const rand = crypto.randomBytes(4).toString('hex').toUpperCase();
  return `OP-${rand}`;
}

function maskAadhaar(val) {
  const digits = String(val || '').replace(/\D/g, '');
  if (!digits) return '';
  const last4 = digits.slice(-4);
  return `XXXX-XXXX-${last4}`;
}

function maskAccount(val) {
  const clean = String(val || '').trim();
  if (!clean) return '';
  if (clean.length <= 4) return 'XXXX' + clean;
  return 'XXXXXX' + clean.slice(-4);
}

function maskPassport(val) {
  const clean = String(val || '').trim().toUpperCase();
  if (!clean) return null;
  if (clean.length <= 3) return '***' + clean;
  return clean.slice(0, 2) + 'XXXXX' + clean.slice(-2);
}

async function register(req, res) {
  try {
    const {
      fullName,
      usernameId,
      email,
      password,
      aadhaarNumber,
      bankAccountNumber,
      panNumber,
      passportNumber,
      publicKeyJwk
    } = req.body;

    if (!fullName || !usernameId || !email || !password || !aadhaarNumber || !bankAccountNumber) {
      return res.status(400).json({
        error: 'Full name, username ID, email, password, Aadhaar number, and account number are required.'
      });
    }

    if (String(password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const cleanUsername = String(usernameId).trim().toLowerCase();
    if (!/^[a-z0-9_.-]{3,40}$/.test(cleanUsername)) {
      return res.status(400).json({
        error: 'Username ID must be 3-40 characters (letters, numbers, _, ., -).'
      });
    }

    const cleanAadhaar = String(aadhaarNumber).replace(/\D/g, '');
    if (cleanAadhaar.length !== 12) {
      return res.status(400).json({ error: 'Aadhaar number must be a valid 12-digit number.' });
    }

    const cleanAccount = String(bankAccountNumber).trim();
    if (cleanAccount.length < 6 || cleanAccount.length > 34) {
      return res.status(400).json({ error: 'Enter a valid bank/wallet account number.' });
    }

    const rawPan = panNumber ? String(panNumber).trim().toUpperCase() : '';
    const cleanPan = rawPan.length > 0 ? rawPan : null;
    if (cleanPan && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
      return res.status(400).json({ error: 'Enter a valid PAN number format (e.g. ABCDE1234F) or leave optional.' });
    }

    const rawPassport = passportNumber ? String(passportNumber).trim().toUpperCase() : '';
    const cleanPassport = rawPassport.length > 0 ? rawPassport : null;
    if (cleanPassport && !/^[A-Z0-9]{6,12}$/.test(cleanPassport)) {
      return res.status(400).json({ error: 'Enter a valid passport number (6-12 alphanumeric chars) or leave optional.' });
    }

    const cleanEmail = String(email).trim().toLowerCase();
    const [existingEmail] = await pool.query('SELECT id FROM users WHERE email = ?', [cleanEmail]);
    if (existingEmail.length > 0) {
      return res.status(409).json({ error: 'Email already registered.' });
    }

    const [existingUser] = await pool.query('SELECT id FROM users WHERE username_id = ?', [cleanUsername]);
    if (existingUser.length > 0) {
      return res.status(409).json({ error: 'Username ID already taken.' });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const defaultLimit = Number(process.env.CREDIT_LIMIT_DEFAULT || 1000);

    let walletAddress = generateWalletAddress();
    for (let i = 0; i < 5; i++) {
      const [addrRows] = await pool.query('SELECT id FROM users WHERE wallet_address = ?', [walletAddress]);
      if (addrRows.length === 0) break;
      walletAddress = generateWalletAddress();
    }

    const jwkString = publicKeyJwk
      ? (typeof publicKeyJwk === 'string' ? publicKeyJwk : JSON.stringify(publicKeyJwk))
      : null;

    const [result] = await pool.query(
      `INSERT INTO users
        (full_name, username_id, email, password_hash, wallet_address, public_key_jwk,
         aadhaar_number, bank_account_number, pan_number, passport_number,
         credit_limit, available_balance, due_amount, due_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, NULL)`,
      [
        String(fullName).trim(),
        cleanUsername,
        cleanEmail,
        passwordHash,
        walletAddress,
        jwkString,
        cleanAadhaar,
        cleanAccount,
        cleanPan,
        cleanPassport,
        defaultLimit,
        defaultLimit
      ]
    );

    req.session.userId = result.insertId;
    req.session.walletAddress = walletAddress;

    const [rows] = await pool.query(
      `SELECT id, full_name, username_id, email, wallet_address,
              aadhaar_number, bank_account_number, pan_number, passport_number,
              credit_limit, available_balance, due_amount, due_date, created_at
       FROM users WHERE id = ?`,
      [result.insertId]
    );

    const u = rows[0];
    return res.status(201).json({
      message: 'Account created with 1000 DEMO credit limit.',
      user: {
        ...u,
        aadhaar_masked: maskAadhaar(u.aadhaar_number),
        account_masked: maskAccount(u.bank_account_number),
        passport_masked: maskPassport(u.passport_number)
      }
    });
  } catch (err) {
    console.error('Register error:', err);
    return res.status(500).json({ error: 'Server error during registration.' });
  }
}

async function login(req, res) {
  try {
    const {
      identifier,
      email,
      usernameId,
      password,
      aadhaarNumber,
      bankAccountNumber,
      panNumber,
      passportNumber,
      publicKeyJwk
    } = req.body;

    const loginId = String(identifier || email || usernameId || '').trim().toLowerCase();

    if (!loginId || !password) {
      return res.status(400).json({ error: 'Username ID / Email and password are required.' });
    }

    const [rows] = await pool.query(
      'SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(username_id) = ?',
      [loginId, loginId]
    );
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const user = rows[0];
    const ok = await bcrypt.compare(String(password), user.password_hash);
    if (!ok) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    if (aadhaarNumber && String(aadhaarNumber).replace(/\D/g, '').length > 0) {
      const cleanAadhaar = String(aadhaarNumber).replace(/\D/g, '');
      if (user.aadhaar_number && cleanAadhaar !== String(user.aadhaar_number)) {
        return res.status(401).json({ error: 'Aadhaar number does not match registered profile.' });
      }
    }

    if (bankAccountNumber && String(bankAccountNumber).trim().length > 0) {
      const cleanAcc = String(bankAccountNumber).trim();
      if (user.bank_account_number && cleanAcc !== String(user.bank_account_number).trim()) {
        return res.status(401).json({ error: 'Account number does not match registered profile.' });
      }
    }

    if (panNumber && String(panNumber).trim().length > 0) {
      const cleanPan = String(panNumber).trim().toUpperCase();
      if (user.pan_number && cleanPan !== String(user.pan_number).toUpperCase()) {
        return res.status(401).json({ error: 'PAN number does not match registered profile.' });
      }
    }

    if (passportNumber && String(passportNumber).trim().length > 0) {
      const cleanPassport = String(passportNumber).trim().toUpperCase();
      if (user.passport_number && cleanPassport !== String(user.passport_number).toUpperCase()) {
        return res.status(401).json({ error: 'Passport number does not match registered profile.' });
      }
    }

    if (publicKeyJwk) {
      const jwkString = typeof publicKeyJwk === 'string' ? publicKeyJwk : JSON.stringify(publicKeyJwk);
      await pool.query('UPDATE users SET public_key_jwk = ? WHERE id = ?', [jwkString, user.id]);
    }

    req.session.userId = user.id;
    req.session.walletAddress = user.wallet_address;

    return res.json({
      message: 'Logged in successfully.',
      user: {
        id: user.id,
        full_name: user.full_name,
        username_id: user.username_id,
        email: user.email,
        wallet_address: user.wallet_address,
        aadhaar_masked: maskAadhaar(user.aadhaar_number),
        account_masked: maskAccount(user.bank_account_number),
        pan_number: user.pan_number || null,
        passport_masked: maskPassport(user.passport_number),
        credit_limit: Number(user.credit_limit),
        available_balance: Number(user.available_balance),
        due_amount: Number(user.due_amount),
        due_date: user.due_date
      }
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ error: 'Server error during login.' });
  }
}

async function logout(req, res) {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    return res.json({ message: 'Logged out.' });
  });
}

async function me(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT id, full_name, username_id, email, wallet_address, public_key_jwk,
              aadhaar_number, bank_account_number, pan_number, passport_number,
              credit_limit, available_balance, due_amount, due_date, created_at
       FROM users WHERE id = ?`,
      [req.session.userId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found.' });
    }

    const user = rows[0];
    const isOverdue = Boolean(user.due_date && Number(user.due_amount) > 0 && new Date(user.due_date) < new Date());

    return res.json({
      user: {
        ...user,
        aadhaar_masked: maskAadhaar(user.aadhaar_number),
        account_masked: maskAccount(user.bank_account_number),
        pan_number: user.pan_number || null,
        passport_masked: maskPassport(user.passport_number),
        credit_limit: Number(user.credit_limit),
        available_balance: Number(user.available_balance),
        due_amount: Number(user.due_amount),
        is_overdue: isOverdue
      }
    });
  } catch (err) {
    console.error('Fetch me error:', err);
    return res.status(500).json({ error: 'Failed to load profile.' });
  }
}

async function updatePublicKey(req, res) {
  try {
    const { publicKeyJwk } = req.body;
    if (!publicKeyJwk) {
      return res.status(400).json({ error: 'publicKeyJwk is required.' });
    }
    const jwkString = typeof publicKeyJwk === 'string' ? publicKeyJwk : JSON.stringify(publicKeyJwk);
    await pool.query('UPDATE users SET public_key_jwk = ? WHERE id = ?', [jwkString, req.session.userId]);
    return res.json({ message: 'Public key registered.' });
  } catch (err) {
    console.error('Update key error:', err);
    return res.status(500).json({ error: 'Failed to update public key.' });
  }
}

module.exports = { register, login, logout, me, updatePublicKey };
