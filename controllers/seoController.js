import productModel from '../models/productModel.js'
import categoryModel from '../models/category/categoryModel.js'
import DeliveryChargesModel from '../models/deliverychargesModel.js'

export const SITE = 'https://www.vibeculture.in'

const xml = (str = '') => String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const plain = html => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
const productUrl = p => `${SITE}/product/${p.seo?.slug || p._id}`
const inStock = p => (p.variants?.length ? p.variants.some(v => v.quantity > 0) : true)
const jpg = src => {
    let s = String(src || '').trim()
    if (s.startsWith('//')) s = `https:${s}`
    if (s.includes('res.cloudinary.com') && s.includes('/upload/') && !/\/upload\/[^/]*f_/.test(s)) {
        s = s.replace('/upload/', '/upload/f_jpg,w_1200,q_auto/')
    }
    return s
}

// Fill any empty SEO field from the product itself, so every listing is search-ready.
export const autoSeo = (seo = {}, { name, description, price, categoryName }) => {
    const desc = plain(description)
    const cat = categoryName ? ` ${categoryName}` : ''
    const out = { ...seo }
    if (!out.metaTitle) out.metaTitle = `${name} | Buy${cat} Online | VibeCulture`.slice(0, 70)
    if (!out.metaDescription) {
        const lead = desc ? desc.slice(0, 110).replace(/\s+\S*$/, '') + '.' : `Shop ${name} at VibeCulture.`
        out.metaDescription = `${lead} ${price ? `Just ₹${price}. ` : ''}Free delivery options, COD & easy returns across India.`.slice(0, 160)
    }
    if (!out.metaKeywords) {
        const words = [name, `${name} online`, categoryName, categoryName && `men ${categoryName.toLowerCase()}`, `buy ${String(categoryName || 'clothing').toLowerCase()} online india`, 'vibeculture']
        out.metaKeywords = [...new Set(words.filter(Boolean).map(w => String(w).toLowerCase()))].join(', ')
    }
    return out
}

export const freeDeliveryAbove = async () => {
    const rules = await DeliveryChargesModel.find({}, 'minAmount').lean()
    return rules.length ? Math.max(...rules.map(r => r.minAmount)) : 0
}

// Google Merchant Center product feed (free listings on Google Shopping): add SITE/feed.xml in Merchant Center.
export const getProductFeed = async (req, res) => {
    try {
        const products = await productModel.find({}).populate('category').sort({ date: -1 }).lean()
        const items = products.map(p => {
            const extra = (p.image || []).slice(1, 10).map(img => `<g:additional_image_link>${xml(jpg(img))}</g:additional_image_link>`).join('')
            const sizes = (p.sizes || []).length ? `<g:size>${xml(p.sizes.join('/'))}</g:size>` : ''
            return `<item>
<g:id>${p._id}</g:id>
<g:title>${xml(p.name)}</g:title>
<g:description>${xml(plain(p.description).slice(0, 4900) || p.name)}</g:description>
<g:link>${xml(productUrl(p))}</g:link>
<g:image_link>${xml(jpg(p.image?.[0]))}</g:image_link>${extra}
<g:availability>${inStock(p) ? 'in_stock' : 'out_of_stock'}</g:availability>
<g:price>${Number(p.price).toFixed(2)} INR</g:price>
<g:brand>VibeCulture</g:brand>
<g:condition>new</g:condition>
<g:identifier_exists>no</g:identifier_exists>
<g:gender>male</g:gender>
<g:age_group>adult</g:age_group>
<g:google_product_category>1604</g:google_product_category>
${p.category?.name ? `<g:product_type>${xml(p.category.name)}</g:product_type>` : ''}${sizes}
</item>`
        }).join('\n')
        res.setHeader('Content-Type', 'application/xml; charset=utf-8')
        res.setHeader('Cache-Control', 'public, max-age=3600')
        res.send(`<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>VibeCulture</title>
<link>${SITE}</link>
<description>Premium men's T-shirts, lowers, jeans and underwear from VibeCulture, India</description>
${items}
</channel>
</rss>`)
    } catch (error) {
        console.log(error)
        res.status(500).send('Error generating feed')
    }
}

// llms.txt: a plain summary of the store for AI assistants and answer engines (GEO / AEO).
export const getLlmsTxt = async (req, res) => {
    try {
        const [products, categories, freeAbove] = await Promise.all([
            productModel.find({}, 'name price seo category date bestseller').populate('category', 'name').sort({ date: -1 }).limit(300).lean(),
            categoryModel.find({}, 'name').lean(),
            freeDeliveryAbove(),
        ])
        const prices = products.map(p => p.price).filter(Boolean)
        const lo = Math.min(...prices), hi = Math.max(...prices)
        const range = !prices.length ? '' : lo === hi ? `₹${lo}` : `₹${lo} – ₹${hi}`
        const lines = [
            '# VibeCulture',
            '',
            `> VibeCulture is an Indian online clothing brand for men selling premium T-shirts, lowers, jeans and underwear${range ? `, priced ${range}` : ''}. It ships across India with Cash on Delivery and secure online payment (UPI, cards, net banking via Razorpay).`,
            '',
            '## Key facts',
            `- Website: ${SITE}`,
            '- Ships to: all of India',
            '- Payment: Cash on Delivery (COD), UPI, debit/credit cards, net banking',
            freeAbove ? `- Free delivery on orders above ₹${freeAbove}` : '- Delivery fee shown at checkout',
            '- Returns: 7-day easy returns',
            '- Delivery time: usually 3–7 days',
            '- Guest checkout: no account needed to order',
            '',
            '## Shop',
            `- [All products](${SITE}/collection)`,
            ...categories.map(c => `- [${c.name}](${SITE}/collection?category=${c._id})`),
            '',
            '## Products',
            ...products.map(p => `- [${p.name}](${productUrl(p)}): ₹${p.price}${p.category?.name ? `, ${p.category.name}` : ''}${p.bestseller ? ', bestseller' : ''}`),
            '',
            '## Pages',
            `- [About VibeCulture](${SITE}/about)`,
            `- [Contact](${SITE}/contact)`,
            `- [Sitemap](${SITE}/sitemap.xml)`,
        ]
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.setHeader('Cache-Control', 'public, max-age=3600')
        res.send(lines.join('\n') + '\n')
    } catch (error) {
        console.log(error)
        res.status(500).send('Error generating llms.txt')
    }
}

// schema.org Product markup, shared by the crawler preview page
export const productJsonLd = (p) => ({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: p.name,
    image: (p.image || []).map(jpg),
    description: plain(p.description).slice(0, 500) || p.name,
    sku: String(p._id),
    brand: { '@type': 'Brand', name: 'VibeCulture' },
    category: p.category?.name,
    offers: {
        '@type': 'Offer',
        url: productUrl(p),
        priceCurrency: 'INR',
        price: String(p.price),
        itemCondition: 'https://schema.org/NewCondition',
        availability: inStock(p) ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        seller: { '@type': 'Organization', name: 'VibeCulture' },
        shippingDetails: {
            '@type': 'OfferShippingDetails',
            shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'IN' },
            deliveryTime: {
                '@type': 'ShippingDeliveryTime',
                handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' },
                transitTime: { '@type': 'QuantitativeValue', minValue: 3, maxValue: 7, unitCode: 'DAY' },
            },
        },
        hasMerchantReturnPolicy: {
            '@type': 'MerchantReturnPolicy',
            applicableCountry: 'IN',
            returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow',
            merchantReturnDays: 7,
            returnMethod: 'https://schema.org/ReturnByMail',
        },
    },
})
