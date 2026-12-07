const { z } = require('zod');
const { cleanHtml } = require('../../lib/richText');

// Blank clears the category (null); absent leaves it untouched on an edit.
const category = z.string().trim().max(80).nullable().optional().transform((v) => (v === undefined ? undefined : v || null));

// The size that counts is what gets stored: styling pasted from Word is removed first.
const content = z.string().max(2000000, 'The policy text is too long')
  .transform(cleanHtml)
  .pipe(z.string().max(200000, 'The policy text is too long'));

const createSchema = z.object({
  title: z.string().trim().min(1).max(200),
  category,
  content: content.default(''),
  is_published: z.boolean().optional(),
});

const updateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    category,
    content: content.optional(),
    is_published: z.boolean().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Provide at least one field to update' });

module.exports = { createSchema, updateSchema };
