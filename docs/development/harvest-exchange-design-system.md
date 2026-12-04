# Harvest Exchange design system

The public landing at / introduces AgroTrust. The workspace overview lives at /overview. The sidebar groups trading, quality and verification. Its expanded and compact desktop states persist locally, and on narrow screens it opens as a drawer. The theme selector offers system, light and dark settings.

| Token | Hex | Use |
| --- | --- | --- |
| Forest | #243D30 | Brand and primary actions in light mode |
| Ivory | #F5F3EA | Warm neutral surface and printed certificate |
| Sage | #B7C88B | Selected states and dark-mode action accents |
| Gold | #B68A49 | Certificate borders and decorative details |
| Ink | #26362B | Primary copy on light surfaces |

Fraunces is the display and wordmark font. DM Sans is the interface font. IBM Plex Mono is used for prices and technical identifiers. The fonts are bundled locally via Fontsource and distributed under the SIL Open Font License. Use the semantic tokens in frontend/src/style.css when adding screens. Pair status colors with meaningful words, keep focus indicators visible, and respect reduced-motion preferences. At 840px the navigation becomes a drawer. At 540px the certificate verification form becomes single-column.

Use a market card for browsing and the table for rapid comparison. Keep bids and totals in ETH for display and wei on the contract boundary. Show a bid chart only when two or more recorded bid prices exist. Use the transaction review dialog before opening the wallet. Inspection decisions are independent of advisory AI predictions and remain locked after review.

The original harvest mark and favicon are in frontend/src/harvest-mark.svg and frontend/public/harvest-favicon.svg. The horizontal lockup is defined in Landing.tsx. The wheat photo is Wheat in field by Rosendahl, released into the public domain. The MetaMask, Ethereum and Hardhat marks identify their corresponding integrations. Follow each project's brand and trademark guidance when reusing those assets.

- [Wheat in field, Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Wheat_in_field.jpg)
- [MetaMask brand assets](https://metamask.com/en-GB/assets)
- [MetaMask extension artwork](https://github.com/MetaMask/metamask-extension/tree/main/app/images)
- [Ethereum assets](https://ethereum.org/assets/)
- [Hardhat project and website artwork](https://github.com/NomicFoundation/hardhat)
- [Fraunces](https://fontsource.org/fonts/fraunces), [DM Sans](https://fontsource.org/fonts/dm-sans), [IBM Plex Mono](https://fontsource.org/fonts/ibm-plex-mono)

The design references informed hierarchy, price scanning, transaction review, status clarity and agricultural imagery. The AgroTrust assets and layouts were implemented for this repository. [Linear](https://linear.app), [Kraken Pro](https://pro.kraken.com), [Uniswap](https://app.uniswap.org), [Stripe](https://stripe.com), [Regrow](https://www.regrow.ag).

## Development log

Issue #29 uses the member-2/29-harvest-exchange branch and stacks on final-delivery PR #28. The frontend preserves existing contract and service integrations. Browser checks covered the new landing, themes, market controls, forward and reverse details, bid review, model comparison, evaluation and public certificate. The inspector and negotiation screens showed their sign-in gates in the browser. The signed API smoke tests separately verified negotiations, evidence access, inspection decisions, certificate recording and real-time bid events. Actual forward and reverse fixtures finalized on chain.

The production frontend build passed. Local suites passed with 3 frontend, 3 backend, 6 Python and 11 Solidity tests. MetaMask signing and native printing still need a manual browser pass. Commodity metadata marked as demo is illustrative, and linked certificates only appear where verifiable data is available. The activity page covers confirmed wallet bids and offers.

## Component patterns

Use the existing shell spacing before introducing new tokens. A compact control can use a half-rem gap, labels and controls can use a three-quarter-rem gap, and cards use roughly one rem of internal padding. Use Lucide Menu for the mobile navigation toggle, Printer for the certificate print action, and BadgeCheck for a verified result. Pair icons with text or an accessible name. Use primary actions for the next step and secondary actions for alternatives. For example, the trade ticket can use a primary Review Bid button and the shared ConfirmAction component with a secondary Cancel action. Keep labels visible during data entry and put result announcements near the action that triggered them. Use short opacity or color transitions for interactive feedback and disable scan animation when reduced motion is requested.

## Creative landing follow-up

December 4, 2026. The follow-up for #29 and PR #30 replaces the public composition with full-bleed field photography, a layered hero, a glass information panel, commodity photography, a pausable ticker, an alternating timeline, and explicitly illustrative technology demonstrations. The browser checks observed different transforms for the photo, foreground, panel, and CTA, a five-image photo trail, scroll arrival, ticker pause, theme persistence, three technology modes, marketplace navigation, and a 390px page without horizontal scrolling. The static reduced-motion CSS is present. An OS-level reduced-motion browser pass and a video recording were not performed.

Original AI-generated field and commodity photographs are bundled as optimized WebP assets in frontend/public/harvest. The isolated foreground wheat SVG was drawn for this landing page. The Ethereum mark is the repository's existing brand asset. No packages were added. Motion uses native pointer events, interpolated requestAnimationFrame updates, IntersectionObserver and CSS. The glass panel, trail and ticker are decorative. Real product links continue to use existing routes.

Motion and composition references consulted were [Codrops](https://tympanus.net/codrops/) and the [GSAP Showcase](https://gsap.com/showcase/).

## GreenFarm-inspired art direction revision

December 4, 2026. The public landing uses the published [GreenFarm / ABUNDANCE concept](https://dribbble.com/shots/26058212-Sustainable-Agriculture-Website-Where-Design-Meets-Cultivation) as composition inspiration. AgroTrust uses its own photography, brand, copy and layout. The daylight field, laboratory scene and transparent wheat stalks are original generated imagery optimized as WebP. Existing commodity and dusk imagery are retained. No runtime dependencies were added.

The hero uses three pointer-driven depths and a single clipped optical lens, with pointer and reduced-motion media gates. The journey uses a bounded sticky section, CSS perspective and scroll-linked card transforms. It becomes a native horizontal snap rail on small screens and under reduced motion. The landing theme control shares the existing workspace preference. The footer shows the local chain only after the existing RPC responds with chain 31337.

Browser checks covered light and dark themes, independent hero transforms, lens activation, desktop scene advancement and card depth, keyboard interaction, the 390px layout and horizontal reel advancement, and all seven footer workspace destinations. The production build and three existing frontend tests passed. The mobile flat presentation was checked in the browser. OS-level reduced motion and video recording were not exercised.
