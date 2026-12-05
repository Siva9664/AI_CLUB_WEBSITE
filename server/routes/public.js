import { Readable } from 'node:stream';
import { Router } from 'express';
import { queryOne, queryRows, json } from '../db.js';
import { sendStoredFile } from '../storage.js';
import { approvedSourceIds } from '../news/service.js';

const router = Router();

const siteVideos = new Set([
  'hero-particle-ribbon-web.mp4',
  'section-discover.mp4',
  'section-create.mp4',
  'section-connect.mp4',
]);

router.get('/content', async (req, res, next) => {
  try {
    const { page, type } = req.query;
    const filters = ["status = 'published'",`NOT EXISTS (SELECT 1 FROM news_details n LEFT JOIN news_sources s ON s.id=n.source_id
      WHERE n.content_id=content_entries.id AND (n.approval<>'approved' OR n.archived=TRUE OR
        (n.source_id IS NOT NULL AND (s.enabled IS NOT TRUE OR NOT (n.source_id=ANY($1::text[]))))))`];
    const values = [approvedSourceIds];
    if (page) {
      values.push(String(page));
      filters.push(`page_key = $${values.length}`);
    }
    if (type) {
      values.push(String(type));
      filters.push(`type = $${values.length}`);
    }
    const rows = await queryRows(
      `SELECT id, type, page_key, section_key, title, excerpt, body, payload, sort_order, published_at, updated_at
       FROM content_entries WHERE ${filters.join(' AND ')}
       ORDER BY page_key, sort_order, created_at`,
      values
    );
    res.json({ items: rows.map((row) => ({ ...row, payload: json(row.payload, {}) })) });
  } catch (error) {
    next(error);
  }
});

router.get('/gallery', async (req, res, next) => {
  try {
    const items = await queryRows(
      `SELECT g.*, c.name AS category_name, c.slug AS category_slug,
          f.id AS media_file_id, thumb.id AS thumbnail_file_id,
          f.mime_type, f.original_name, a.name AS album_name
       FROM gallery_items g
       LEFT JOIN gallery_categories c ON c.id = g.category_id
       JOIN files f ON f.id = g.file_id AND f.purpose = 'cms' AND f.kind = 'image'
       LEFT JOIN files thumb ON thumb.id = g.thumbnail_file_id AND thumb.purpose = 'cms' AND thumb.kind = 'image'
       LEFT JOIN gallery_albums a ON a.id = g.album_id
       WHERE g.status IN ('published','scheduled') AND g.visibility IN ('PUBLIC','BOTH')
         AND (g.published_at IS NULL OR g.published_at <= NOW())
         AND (g.expires_at IS NULL OR g.expires_at > NOW())
         AND (a.id IS NULL OR (a.status IN ('published','scheduled') AND a.visibility IN ('PUBLIC','BOTH')
           AND (a.published_at IS NULL OR a.published_at <= NOW()) AND (a.expires_at IS NULL OR a.expires_at > NOW())))
       ORDER BY g.sort_order, g.created_at DESC`
    );
    const categories = await queryRows('SELECT * FROM gallery_categories ORDER BY name');
    res.json({ items:items.map(item=>({
      ...item,
      media_url:`/api/public/gallery/media/${item.media_file_id}`,
      thumbnail_url:item.thumbnail_file_id?`/api/public/gallery/media/${item.thumbnail_file_id}`:null,
    })), categories });
  } catch (error) {
    next(error);
  }
});

router.get('/gallery/media/:id', async (req,res,next) => {
  try {
    const file=await queryOne(`SELECT f.* FROM files f WHERE f.id=$1 AND f.purpose='cms' AND f.kind='image'
      AND EXISTS (SELECT 1 FROM gallery_items g LEFT JOIN gallery_albums a ON a.id=g.album_id
        WHERE (g.file_id=f.id OR g.thumbnail_file_id=f.id)
          AND g.status IN ('published','scheduled') AND g.visibility IN ('PUBLIC','BOTH')
          AND (g.published_at IS NULL OR g.published_at<=NOW()) AND (g.expires_at IS NULL OR g.expires_at>NOW())
          AND (a.id IS NULL OR (a.status IN ('published','scheduled') AND a.visibility IN ('PUBLIC','BOTH')
            AND (a.published_at IS NULL OR a.published_at<=NOW()) AND (a.expires_at IS NULL OR a.expires_at>NOW()))))`,[req.params.id]);
    if(!file)return res.status(404).json({error:'Gallery media not found.'});
    res.set('Cache-Control','private, no-store');
    await sendStoredFile(file,res,'inline');
  } catch(error) { next(error); }
});

router.get('/settings', async (req, res, next) => {
  try {
    const rows = await queryRows('SELECT key, value FROM settings WHERE is_public = TRUE');
    res.json({ settings: Object.fromEntries(rows.map((row) => [row.key, json(row.value, row.value)])) });
  } catch (error) {
    next(error);
  }
});

router.get('/media/:name', async (req, res, next) => {
  try {
    const name = String(req.params.name || '');
    if (!siteVideos.has(name)) return res.status(404).json({ error: 'Media not found.' });
    const { getStoredObjectUrl } = await import('../storage.js');
    const url = await getStoredObjectUrl(`site-videos/${name}`, 3600);
    if (url) return res.redirect(302, url);
    const fallbackBase = String(process.env.MEDIA_FALLBACK_BASE_URL || '').replace(/\/$/, '');
    if (fallbackBase) {
      const upstream = await fetch(`${fallbackBase}/${name}`, {
        headers: req.get('range') ? { Range: req.get('range') } : undefined,
      });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).json({ error: 'Fallback media could not be loaded.' });
      }
      for (const header of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'last-modified']) {
        const value = upstream.headers.get(header);
        if (value) res.setHeader(header, value);
      }
      res.status(upstream.status);
      if (!upstream.body) return res.end();
      return Readable.fromWeb(upstream.body).pipe(res);
    }
    return res.redirect(302, `/${name}`);
  } catch (error) {
    next(error);
  }
});

router.get('/achievements', async (req, res, next) => {
  try {
    const items = await queryRows(
      `SELECT a.id, a.title, a.description, a.achievement_type, a.category, a.event_name,
          a.event_date, a.award_details, a.position, a.created_at,
          f.public_url AS photo_url, f.mime_type AS photo_mime,
          COALESCE(json_agg(json_build_object('name',u.name,'role',acs.role)) FILTER (WHERE u.id IS NOT NULL),'[]') AS students
       FROM achievements a
       LEFT JOIN files f ON f.id = a.file_id AND f.is_public = TRUE AND f.purpose = 'cms'
       LEFT JOIN achievement_students acs ON acs.achievement_id = a.id
       LEFT JOIN users u ON u.id = acs.student_id AND u.role = 'student' AND u.status = 'active'
       WHERE a.status = 'published' AND a.is_public = TRUE
       GROUP BY a.id, f.public_url, f.mime_type
       ORDER BY a.event_date DESC NULLS LAST, a.created_at DESC`
    );
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

router.get('/guests', async (req, res, next) => {
  try {
    const items = await queryRows(
      `SELECT g.id, g.name, g.designation, g.organization, g.bio, g.event_name,
          g.event_date, g.sort_order,
          f.public_url AS photo_url, f.mime_type AS photo_mime
       FROM guests g
       LEFT JOIN files f ON f.id = g.photo_file_id AND f.is_public = TRUE AND f.purpose = 'cms'
       WHERE g.status = 'published' AND g.is_public = TRUE
       ORDER BY g.sort_order, g.event_date DESC NULLS LAST, g.created_at DESC`
    );
    res.json({ items });
  } catch (error) {
    next(error);
  }
});

router.get('/files/:id', async (req, res, next) => {
  try {
    const record = await queryOne(`SELECT f.* FROM files f WHERE f.id=$1 AND f.is_public=TRUE AND f.purpose='cms'
      AND (NOT EXISTS (SELECT 1 FROM gallery_managed_files m WHERE m.file_id=f.id)
        OR EXISTS (SELECT 1 FROM gallery_items g LEFT JOIN gallery_albums a ON a.id=g.album_id
          WHERE (g.file_id=f.id OR g.thumbnail_file_id=f.id) AND g.status IN ('published','scheduled')
            AND g.visibility IN ('PUBLIC','BOTH') AND (g.published_at IS NULL OR g.published_at<=NOW())
            AND (g.expires_at IS NULL OR g.expires_at>NOW())
            AND (a.id IS NULL OR (a.status IN ('published','scheduled') AND a.visibility IN ('PUBLIC','BOTH')
              AND (a.published_at IS NULL OR a.published_at<=NOW()) AND (a.expires_at IS NULL OR a.expires_at>NOW())))))`, [req.params.id]);
    if (!record) return res.status(404).json({ error: 'File not found.' });
    const { sendStoredFile } = await import('../storage.js');
    await sendStoredFile(record, res, 'inline');
  } catch (error) {
    next(error);
  }
});

export default router;
