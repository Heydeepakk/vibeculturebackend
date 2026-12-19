import Anthropic from '@anthropic-ai/sdk'
import categoryModel from '../models/category/categoryModel.js'

// Reads the product photos and drafts every listing field, so the admin only snaps photos and sets a price.
// Needs ANTHROPIC_API_KEY on the server; without it the admin panel falls back to its own templates.
let client = null
const getClient = () => (client ||= new Anthropic())

// Cloudinary can hand us a small JPEG of the upload, which keeps the request light
const smallImage = url => {
    const src = String(url || '').trim()
    if (src.includes('res.cloudinary.com') && src.includes('/upload/') && !/\/upload\/[^/]*w_\d/.test(src)) {
        return src.replace('/upload/', '/upload/f_jpg,w_900,q_auto/')
    }
    return src
}

const describeProduct = async (req, res) => {
    try {
        if (!process.env.ANTHROPIC_API_KEY) {
            return res.json({ success: false, code: 'no_ai', message: 'AI auto-fill is not set up on the server (ANTHROPIC_API_KEY missing)' })
        }
        const imageUrls = (Array.isArray(req.body.imageUrls) ? req.body.imageUrls : [])
            .filter(u => /^https:\/\//.test(String(u))).slice(0, 4)
        if (!imageUrls.length) return res.json({ success: false, message: 'Add at least one photo first' })

        const categories = await categoryModel.find({}, 'name').lean()
        const categoryIds = categories.map(c => String(c._id))
        const hint = String(req.body.hint || '').slice(0, 300)
        const price = Number(req.body.price) || null

        const schema = {
            type: 'object',
            properties: {
                name: { type: 'string', description: 'Product title, 3-7 words, e.g. "Black Oversized Cotton Tee"' },
                description: { type: 'string', description: 'Plain text, no markdown. 3 short paragraphs separated by a blank line: what it is and how it looks; fabric and fit (only what the photo supports, say "soft cotton-blend" style wording rather than inventing exact specs); how to style it. Then a final line starting "Care:" with general wash care.' },
                category_id: { type: 'string', enum: [...categoryIds, 'none'], description: 'The best matching category id, or "none"' },
                color: { type: 'string', description: 'Main colour in plain words, e.g. "Olive Green"' },
                meta_title: { type: 'string', description: 'SEO title under 60 characters, ending with "| VibeCulture"' },
                meta_description: { type: 'string', description: 'SEO description, 140-155 characters, mentions buying online in India' },
                keywords: { type: 'array', items: { type: 'string' }, description: '6-10 search phrases Indian shoppers would type' },
            },
            required: ['name', 'description', 'category_id', 'color', 'meta_title', 'meta_description', 'keywords'],
            additionalProperties: false,
        }

        const categoryList = categories.map(c => `${c._id}: ${c.name}`).join('\n') || '(no categories yet)'
        const response = await getClient().beta.messages.create({
            model: 'claude-opus-5-5',
            max_tokens: 16000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: { effort: 'low', format: { type: 'json_schema', schema } },
            system: 'You write product listings for VibeCulture, an Indian streetwear and menswear brand (T-shirts, lowers, jeans, underwear). Write in clear, warm, confident English for mobile shoppers. Describe only what is visible in the photos; never invent certifications, exact GSM, or discounts.',
            messages: [{
                role: 'user',
                content: [
                    ...imageUrls.map(url => ({ type: 'image', source: { type: 'url', url: smallImage(url) } })),
                    { type: 'text', text: `Write the listing for this product. The first photo is the front.\n\nStore categories (id: name):\n${categoryList}${price ? `\n\nPrice: ₹${price}` : ''}${hint ? `\n\nNote from the store owner: ${hint}` : ''}` },
                ],
            }],
        })

        if (response.stop_reason === 'refusal') return res.json({ success: false, message: 'The AI could not describe these photos. Please fill the details in.' })
        const text = response.content.find(b => b.type === 'text')?.text
        if (!text) return res.json({ success: false, message: 'The AI returned no listing. Please try again.' })
        const draft = JSON.parse(text)

        res.json({
            success: true,
            draft: {
                name: draft.name,
                description: draft.description,
                category: draft.category_id !== 'none' ? draft.category_id : '',
                color: draft.color,
                seo: { metaTitle: draft.meta_title, metaDescription: draft.meta_description, metaKeywords: (draft.keywords || []).join(', ') },
            },
        })
    } catch (error) {
        console.log('AI describe error:', error)
        if (error instanceof Anthropic.AuthenticationError) return res.json({ success: false, code: 'no_ai', message: 'The ANTHROPIC_API_KEY on the server is not valid' })
        if (error instanceof Anthropic.RateLimitError) return res.json({ success: false, message: 'AI is busy, try again in a minute' })
        res.json({ success: false, message: 'AI auto-fill failed: ' + error.message })
    }
}

export { describeProduct }
