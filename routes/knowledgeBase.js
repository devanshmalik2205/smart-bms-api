const express = require('express');
const pool = require('../db/connection');
const router = express.Router();

const safeParseInt = (value, fallback = 1) => {
    if (!value || value === 'undefined' || isNaN(parseInt(value, 10))) {
        return fallback;
    }
    return parseInt(value, 10);
};

// ── GET ALL ARTICLES ──────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
    const orgId = safeParseInt(req.headers['x-org-id'], 1);
    const { search, category } = req.query;

    try {
        let query = `
            SELECT id, title, content, category, tags, author_id, author_name,
                   is_published, views, created_at, updated_at
            FROM knowledge_base
            WHERE org_id = $1 AND is_published = true
        `;
        const params = [orgId];

        if (search) {
            params.push(`%${search}%`);
            query += ` AND (title ILIKE $${params.length} OR content ILIKE $${params.length})`;
        }

        if (category && category.toLowerCase() !== 'all') {
            params.push(category.toLowerCase());
            query += ` AND category ILIKE $${params.length}`;
        }

        query += ` ORDER BY created_at DESC`;

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('❌ KB GET ERROR TYPE:', typeof err);
        console.error('❌ KB GET ERROR CODE:', err?.code);
        console.error('❌ KB GET ERROR STACK:', err?.stack);
        console.error('❌ KB GET ERROR JSON:', JSON.stringify(err, Object.getOwnPropertyNames(err || {})));
        res.status(500).json({ error: `Database Error: ${err?.message}` });
    }
});

// ── POST CREATE ARTICLE ────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
    const userId = req.headers['x-user-id'];
    const orgId = safeParseInt(req.headers['x-org-id'], 1);
    const parsedUserId = safeParseInt(userId, null);

    const { title, content, category = 'general', tags = [], author_name } = req.body;

    try {
        const result = await pool.query(
            `INSERT INTO knowledge_base (title, content, category, tags, author_id, author_name, org_id, is_published)
             VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING *`,
            [title.trim(), content.trim(), category.toLowerCase(), tags, parsedUserId, author_name || 'Anonymous', orgId]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('❌ KB POST ERROR TYPE:', typeof err);
        console.error('❌ KB POST ERROR CODE:', err?.code);
        console.error('❌ KB POST ERROR STACK:', err?.stack);
        console.error('❌ KB POST ERROR JSON:', JSON.stringify(err, Object.getOwnPropertyNames(err || {})));
        res.status(500).json({ error: `Database Error: ${err?.message}` });
    }
});

module.exports = router;