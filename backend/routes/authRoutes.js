const express = require('express');
const router = express.Router();
const { register, login, logout, me, updatePublicKey } = require('../controllers/authController');
const { requireAuth } = require('../middleware/auth');

router.post('/register', register);
router.post('/login', login);
router.post('/logout', logout);
router.get('/me', requireAuth, me);
router.post('/public-key', requireAuth, updatePublicKey);

module.exports = router;
