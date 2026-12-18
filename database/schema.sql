CREATE DATABASE IF NOT EXISTS offlinevault_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE offlinevault_db;

CREATE TABLE IF NOT EXISTS users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  full_name VARCHAR(120) NOT NULL,
  username_id VARCHAR(60) NOT NULL UNIQUE,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  wallet_address VARCHAR(40) NOT NULL UNIQUE,
  public_key_jwk TEXT NULL,

  -- Identity & Account Details (Demo KYC)
  aadhaar_number VARCHAR(20) NOT NULL,
  bank_account_number VARCHAR(40) NOT NULL,
  pan_number VARCHAR(20) NULL DEFAULT NULL,
  passport_number VARCHAR(30) NULL DEFAULT NULL,

  -- Credit / Pay-Later Demo Wallet Columns (1000 DEMO limit, 7-day due window)
  credit_limit DECIMAL(12, 2) NOT NULL DEFAULT 1000.00,
  available_balance DECIMAL(12, 2) NOT NULL DEFAULT 1000.00,
  due_amount DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
  due_date DATETIME NULL DEFAULT NULL,

  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transactions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  tx_uid VARCHAR(100) NOT NULL UNIQUE,
  sender_user_id INT NULL,
  sender_address VARCHAR(40) NOT NULL,
  receiver_address VARCHAR(40) NOT NULL,
  amount DECIMAL(12, 2) NOT NULL,
  note VARCHAR(255) NULL DEFAULT '',
  mode ENUM('ONLINE', 'OFFLINE_QR', 'REPAY') NOT NULL DEFAULT 'ONLINE',
  status ENUM('VERIFIED', 'PENDING_SYNC', 'RECEIVED_UNVERIFIED', 'REJECTED') NOT NULL DEFAULT 'VERIFIED',
  payload_string LONGTEXT NULL,
  signature_b64 TEXT NULL,
  reject_reason VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  verified_at TIMESTAMP NULL DEFAULT NULL,
  INDEX idx_sender_addr (sender_address),
  INDEX idx_receiver_addr (receiver_address),
  INDEX idx_status (status),
  CONSTRAINT fk_tx_sender FOREIGN KEY (sender_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS repayments (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id INT NOT NULL,
  wallet_address VARCHAR(40) NOT NULL,
  repaid_amount DECIMAL(12, 2) NOT NULL,
  due_before DECIMAL(12, 2) NOT NULL,
  due_after DECIMAL(12, 2) NOT NULL,
  available_before DECIMAL(12, 2) NOT NULL,
  available_after DECIMAL(12, 2) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_repay_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
