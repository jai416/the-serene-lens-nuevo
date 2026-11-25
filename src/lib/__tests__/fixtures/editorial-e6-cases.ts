/**
 * Fixtures M3.5.3/M3.5.5 — casos REALES de E6, E6.1 y E6.2 (contenido
 * generado por Groq en ejecuciones reales, sin modificar) + abstracts REALES
 * de las fuentes originales. Volcado literal de e6-output.txt,
 * e61-output.txt, e62-output.txt y e6-abstracts.json.
 */
import type { BriefSource } from "@/lib/editorial/brief"
import type { DraftPayload } from "@/lib/editorial/content-writer"

export const E6_REAL_SOURCES: BriefSource[] = [
  {
    url: "https://pubmed.ncbi.nlm.nih.gov/43047305/",
    title: "Efficacy of a Dual-Action SPF 50+/PA++++ Sunscreen: A Multi-Targeted Approach to Photoprotection and Skin Barrier Recovery.",
    publisher: "PubMed",
    kind: "paper",
    excerpt: "As sunscreens do not completely block ultraviolet radiation, chronic UVR exposure causes cumulative photodamage, increasing premature photoaging, and skin cancer risk. Hence, an optimal sunscreen should incorporate dual benefits, going beyond photoprotection while actively supporting skin barrier recovery post sun-exposure. To evaluate the broad-spectrum photoprotective and barrier repair efficacy of a dual-action sunscreen with Smart Layers Technology. Primary outcomes included photoprotection and barrier repair; secondary outcomes included pigmentation and skin tone improvement. Photoprotection was evaluated in vivo, single center, evaluator blinded, self-controlled study. Antioxidant activity was examined in an ex vivo human skin model under UVR-induced oxidative stress. Barrier repair was studied in a randomized controlled trial and in vitro UVR-induced epidermal barrier model, measuring filaggrin, loricrin, and claudin-1. Pigmentation and skin tone were assessed in vivo UVR-induced pigmentation model. The dual-action sunscreen demonstrated high photoprotective efficacy, with a mean SPF of 56.2, UVA protection factor of 18.9, and 63.9% water resistance. Reactive oxygen species were reduced by 57.74%, demonstrating antioxidant effects. Post UVR-irritated skin showed significant improvement in skin hydration and accelerated normalization of transepidermal water loss (both p < 0.001). Expression of key barrier proteins, filaggrin, loricrin, and claudin-1, increased by 273.68%, 139.39%, and 167.57% respectively versus negative control. Skin brightness improved significantly (L*value; p < 0.001) with a significant reduction in pigmentation (a*value; p < 0.01) versus negative control. Skin melanin index and individual typology angle improved significantly (p < 0.05) compared to negative control. The dual-action sunscreen addresses photodamage prevention and barrier recovery through broad-spectrum photoprotection and UVR-exposure skin barrier repair.",
    publishedAt: new Date("2026-10-22"),
  },
  {
    url: "https://pubmed.ncbi.nlm.nih.gov/43048974/",
    title: "Dermatological conditions in endurance athletes: prevalence and associated factors in a cross-sectional online survey.",
    publisher: "PubMed",
    kind: "paper",
    excerpt: "The aim of this study was to evaluate the prevalence of dermatological conditions among endurance athletes and investigate associations with demographic and sports-related variables. A cross-sectional online survey was conducted among 400 Brazilian adult endurance athletes, defined as individuals regularly training ≥10 h/week and/or participating in long-distance endurance events. Participants completed a structured questionnaire including demographic data, sports-related variables, sun exposure, photoprotection habits, and self-reported dermatological conditions. Associations between sports modalities and dermatological outcomes were assessed using logistic regression, with effect sizes expressed as odds ratios and 95%CIs. Dermatological conditions were highly prevalent, with mechanically induced lesions representing the most frequent group. The most common conditions were foot blisters (73.8%), excoriations (59.0%), calluses (56.3%), abrasions (54.8%), and traumatic onycholysis (53.8%). First-degree sunburn (40.8%) and insect stings (36.3%) were the most frequent inflammatory/environmental conditions. Running was independently associated with foot blisters (OR 5.0; 95%CI 2.2-11.7) and traumatic onycholysis (OR 3.2; 95%CI 1.4-7.6), whereas cycling was associated with bacterial folliculitis (OR 2.7; 95%CI 1.0-7.5). Most athletes reported sun exposure exceeding 1 h per training session, while regular sunscreen use remained incomplete (56.4%). Self-reported skin neoplasms were uncommon but included seven melanoma cases, all among runners. Endurance athletes exhibit a substantial burden of dermatological conditions related to repetitive mechanical stress, ultraviolet exposure, and sport-specific practices. Educational and preventive strategies focused on friction reduction, photoprotection, and early recognition of suspicious skin lesions may reduce short- and long-term morbidity.",
    publishedAt: new Date("2026-11-16"),
  },
  {
    url: "https://pubmed.ncbi.nlm.nih.gov/43049871/",
    title: "Interfacial engineering of a tea polyphenol-coated ZnO/mica nanocomposite for enhanced UV protection and radiative cooling.",
    publisher: "PubMed",
    kind: "paper",
    excerpt: "Conventional sunscreens often cause thermal discomfort under intense sunlight. Herein, we report a tea polyphenol (TP)-coated 2D-2D ZnO/modified mica composite lotion that integrates efficient UV shielding with daytime radiative cooling. Acid-exfoliated mica nanosheets served as a 2D template for the in situ growth of ZnO nanoflakes, forming a sheet-on-sheet heterostructure. Subsequently, TP molecules were assembled onto the ZnO surface through interfacial Zn-O coordination and hydrogen bonding, producing a conformal organic coating. The mica template regulates ZnO morphology and promotes multiple light scattering, while the TP layer simultaneously enhances UV absorption and scavenges reactive oxygen species. The resulting TP@ZnO/modified mica composite offers robust UV protection (SPF = 9.8), high solar reflectance, effective radical-scavenging activities, and favorable shear-thinning rheology. Under simulated sunlight, the lotion on human skin reduces the surface temperature by approximately 8 °C, demonstrating significant passive cooling efficacy. This work provides a promising interfacial engineering strategy for multifunctional skin photoprotection.",
    publishedAt: new Date("2026-11-18"),
  },
]

/** Carrusel REAL de E6 (RECHAZADO: estadística fabricada "68 %"). */
export const E6_PAYLOAD = {
  "format": "CAROUSEL",
  "slides": [
    {
      "number": 1,
      "title": "Protector solar: la clave para una piel saludable",
      "text": "Descubre en pocos pasos qué hace realmente un protector solar y por qué es esencial al iniciar tu rutina de cuidado.",
      "objective": "Captar la atención y presentar la temática.",
      "visualIdea": "Close‑up de una gota de crema sobre una superficie lisa, luz suave que resalta la textura líquida.",
      "scientificRef": ""
    },
    {
      "number": 2,
      "title": "El sol y tu piel: una relación de riesgo",
      "text": "La radiación ultravioleta (UV) penetra la piel y, con exposición continua, genera foto‑daño acumulado, envejecimiento prematuro y aumenta el riesgo de cáncer cutáneo.",
      "objective": "Explicar el problema central.",
      "visualIdea": "Animación de rayos UV impactando una silueta de piel, con áreas resaltadas de daño.",
      "scientificRef": ""
    },
    {
      "number": 3,
      "title": "¿Qué busca un protector solar avanzado?",
      "text": "Un estudio preclínico evaluó un protector SPF 50+/PA++++ con “Smart Layers”. En modelos de laboratorio mostró fotoprotección amplia y señales de ayuda en la recuperación de la barrera cutánea después de la exposición UV.",
      "objective": "Presentar evidencia científica (preclínica).",
      "visualIdea": "Representación de capas microscópicas de la fórmula, con iconos de escudo UV y reparación.",
      "scientificRef": "Efficacy of a Dual-Action SPF 50+/PA++++ Sunscreen, https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "number": 4,
      "title": "¿Por qué es importante usar protector?",
      "text": "En una encuesta a 400 atletas de resistencia en Brasil, el 68 % reportó alguna condición dermatológica y la mayoría indicó exposición solar prolongada sin protección adecuada.",
      "objective": "Mostrar la relevancia real en una población expuesta.",
      "visualIdea": "Gráfica minimalista de barra que indica porcentaje, sobre fondo de pista de atletismo.",
      "scientificRef": "Dermatological conditions in endurance athletes, https://pubmed.ncbi.nlm.nih.gov/43048974/"
    },
    {
      "number": 5,
      "title": "Mito vs realidad",
      "text": "Mito: “Los protectores solo bloquean los rayos UVA”. Realidad: Los protectores de amplio espectro combinan filtros que absorben UVA y UVB. Además, investigaciones están incorporando nano‑partículas de ZnO y mica recubiertas con polifenoles de té para añadir protección UV y reducir la sensación de calor bajo el sol.",
      "objective": "Desmitificar ideas comunes.",
      "visualIdea": "Dividir pantalla: izquierda un mito con nube gris, derecha la realidad con iconos de UVA/UVB y partículas brillantes.",
      "scientificRef": "Interfacial engineering of a tea polyphenol-coated ZnO/mica nanocomposite, https://pubmed.ncbi.nlm.nih.gov/43049871/"
    },
    {
      "number": 6,
      "title": "Resumen rápido",
      "text": "• La radiación UV daña la piel con exposición continua.\n• Los protectores de amplio espectro reducen ese riesgo.\n• Estudios preclínicos exploran fórmulas que también favorecen la barrera cutánea.\n• Innovaciones como ZnO/mica buscan mayor comodidad bajo el sol.",
      "objective": "Ofrecer una guía guardable.",
      "visualIdea": "Tarjeta visual con íconos de sol, escudo, barrera y partículas, estilo minimalista.",
      "scientificRef": ""
    }
  ],
  "cta": "Analiza los ingredientes de tu producto en The Serene Lens antes de incorporarlo a tu rutina.",
  "claimLinks": [
    {
      "claim": "La radiación UV penetra la piel y genera foto‑daño acumulado, envejecimiento prematuro y riesgo de cáncer cutáneo",
      "sourceUrl": null
    },
    {
      "claim": "Protector SPF 50+/PA++++ con Smart Layers mostró fotoprotección amplia y ayuda en la recuperación de la barrera cutánea (estudio preclínico)",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "claim": "68 % de atletas de resistencia reportaron alguna condición dermatológica asociada a exposición solar prolongada",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43048974/"
    },
    {
      "claim": "Nanocompuestos de ZnO/mica recubiertos con polifenoles de té combinan protección UV y reducen la sensación de calor",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43049871/"
    }
  ]
} as unknown as DraftPayload

/** Carrusel REAL de E6.1 (BLOCKED: atribución numérica falsa "100 %"). */
export const E61_PAYLOAD = {
  "format": "CAROUSEL",
  "slides": [
    {
      "number": 1,
      "title": "Protector solar: la clave para una piel saludable",
      "text": "¿Te preguntas qué hace realmente un protector solar? En esta serie descubrirás, con evidencia científica, cómo funciona y por qué es esencial desde el primer paso de tu rutina de cuidado.",
      "objective": "Captar la atención y presentar la temática central",
      "visualIdea": "Close‑up de una gota de crema sobre una superficie brillante, con luz difusa que sugiere el sol; sin rostros, solo textura del producto y reflejos suaves",
      "scientificRef": ""
    },
    {
      "number": 2,
      "title": "¿Por qué el sol daña tu piel?",
      "text": "La radiación ultravioleta (UV) es la causa principal del foto‑envejecimiento y de afecciones cutáneas. En una encuesta a 400 atletas de resistencia se observó una alta frecuencia de problemas dermatológicos asociados al exceso de exposición solar.",
      "objective": "Mostrar la relevancia del problema para el lector",
      "visualIdea": "Ilustración de un reloj solar y una silueta de piel con manchas, estilo minimalista y tonos cálidos",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43048974/"
    },
    {
      "number": 3,
      "title": "Más allá del SPF: acción dual",
      "text": "Los protectores solares de nueva generación combinan filtros UV con componentes que favorecen la recuperación de la barrera cutánea. Un estudio preclínico evaluó un protector SPF 50+/PA++++ con “Smart Layers Technology”, observando protección fotográfica y señales de reparación cutánea en un modelo in vivo.",
      "objective": "Explicar la ciencia detrás de la fotoprotección y la reparación de la barrera",
      "visualIdea": "Representación de capas microscópicas sobre la piel, con iconos de escudos y moléculas antioxidantes",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "number": 4,
      "title": "Tecnología de enfriamiento y protección UV",
      "text": "Investigadores diseñaron un nanocompuesto de ZnO y mica recubierto con polifenoles de té. La estructura 2D‑2D mejora la dispersión de la luz UV y, al mismo tiempo, brinda efecto de enfriamiento radiativo, reduciendo la sensación térmica bajo el sol.",
      "objective": "Presentar innovaciones que combinan protección UV y confort térmico",
      "visualIdea": "Textura de una crema con destellos azulados y partículas brillantes que evocan frescura",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43049871/"
    },
    {
      "number": 5,
      "title": "Mito vs realidad: ¿el SPF 50 bloquea todo?",
      "text": "Aunque un SPF 50 reduce significativamente la transmisión de UVB, ningún filtro bloquea el 100 % de la radiación. Por eso, la aplicación generosa y la reaplicación siguen siendo esenciales para mantener la protección.",
      "objective": "Desmitificar una creencia popular y reforzar buenas prácticas",
      "visualIdea": "Gráfica comparativa de filtrado parcial de rayos UV con un filtro semi‑transparente",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "number": 6,
      "title": "Resumen rápido",
      "text": "• La exposición UV causa daño acumulativo.\n• Los protectores modernos pueden combinar filtrado y reparación de la barrera.\n• Tecnologías emergentes añaden enfriamiento y mayor absorción UV.\n• Ningún SPF es absoluto; la aplicación correcta es clave.\nGuarda esta guía y elige tu protector con confianza.",
      "objective": "Reforzar los puntos clave para que el lector los recuerde",
      "visualIdea": "Tarjeta visual con íconos minimalistas: sol, escudo, hoja de té, gota de crema",
      "scientificRef": ""
    }
  ],
  "cta": "Analiza los ingredientes de tu producto en The Serene Lens antes de incorporarlo a tu rutina.",
  "claimLinks": [
    {
      "claim": "Los protectores solares no bloquean completamente la radiación UV",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "claim": "Estudio preclínico de un protector SPF 50+/PA++++ mostró fotoprotección y señales de reparación de la barrera en modelo in vivo",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "claim": "Encuesta a 400 atletas de resistencia reveló alta prevalencia de afecciones dermatológicas relacionadas con la exposición solar",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43048974/"
    },
    {
      "claim": "Nanocompuesto de ZnO/mica recubierto con polifenoles de té mejora la protección UV y brinda enfriamiento radiativo",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43049871/"
    }
  ]
} as unknown as DraftPayload

/** Carrusel REAL de E6.2 (BLOCKED: "100 %" fabricado en3 slides). */
export const E62_PAYLOAD = {
  "format": "CAROUSEL",
  "slides": [
    {
      "number": 1,
      "title": "¿Qué debes saber del protector solar?",
      "text": "Descubre la ciencia detrás del protector solar y por qué es esencial en tu rutina, incluso si estás empezando a cuidar tu piel.",
      "objective": "Captar la atención y presentar la promesa de aprendizaje.",
      "visualIdea": "Imagen limpia de un frasco de protector solar sobre fondo de luz difusa, con destellos sutiles que evocan la luz solar.",
      "scientificRef": ""
    },
    {
      "number": 2,
      "title": "El problema: la radiación UV",
      "text": "La exposición crónica a radiación ultravioleta genera daño fotográfico acumulado, envejecimiento prematuro y aumenta el riesgo de cáncer de piel.",
      "objective": "Explicar por qué protegerse del sol es vital.",
      "visualIdea": "Ilustración de rayos UV penetrando la piel y provocando cambios microscópicos.",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "number": 3,
      "title": "Más allá de bloquear el sol: barrera cutánea",
      "text": "Un estudio preclínico mostró que una fórmula de protector solar con \"Smart Layers\" mejora la reparación de la barrera cutánea después de la exposición al sol. Sin embargo, ningún protector bloquea el 100 % de los rayos UV.",
      "objective": "Presentar la evidencia de un enfoque dual (protección + reparación).",
      "visualIdea": "Representación de capas microscópicas del producto interactuando con la superficie de la piel.",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "number": 4,
      "title": "Innovación: protección y frescura",
      "text": "Investigadores diseñaron un nanocompuesto de ZnO/mica recubierto con polifenoles de té que combina una alta absorción UV con enfriamiento radiativo, reduciendo la sensación térmica bajo el sol.",
      "objective": "Mostrar avances tecnológicos en formulaciones solares.",
      "visualIdea": "Esquema de partículas 2D‑2D con capas de ZnO y mica, rodeadas de moléculas de té, sobre fondo azul‑blanco.",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43049871/"
    },
    {
      "number": 5,
      "title": "Mito vs. realidad",
      "text": "Mito: \"El protector solar bloquea todo el sol\". Realidad: ningún producto bloquea el 100 % de la radiación UV; por eso se recomienda reaplicar cada 2 h y combinar con ropa y sombra.",
      "objective": "Desmitificar ideas erróneas comunes.",
      "visualIdea": "Dividir la diapositiva en dos paneles: un sol con un escudo parcial (realidad) y un escudo completo tachado (mito).",
      "scientificRef": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "number": 6,
      "title": "Resumen rápido",
      "text": "• La UV daña la piel y aumenta riesgos.\n• Ningún protector bloquea el 100 %.\n• Formulaciones modernas pueden ayudar a reparar la barrera y a reducir el calor.\n• Usa protección diaria y revisa los ingredientes.",
      "objective": "Ofrecer una guía guardable y fácil de recordar.",
      "visualIdea": "Lista de viñetas sobre fondo de textura de crema ligera, con íconos minimalistas.",
      "scientificRef": ""
    },
    {
      "number": 7,
      "title": "¿Listo para elegir mejor?",
      "text": "Analiza los ingredientes de tu protector solar en The Serene Lens antes de incorporarlo a tu rutina.",
      "objective": "Invitar a la acción sin presionar.",
      "visualIdea": "Pantalla de móvil mostrando la herramienta de análisis de ingredientes, rodeada de botellas de protector solar.",
      "scientificRef": ""
    }
  ],
  "cta": "Analiza los ingredientes de tu producto en The Serene Lens antes de incorporarlo a tu rutina.",
  "claimLinks": [
    {
      "claim": "La exposición crónica a radiación ultravioleta genera daño fotográfico acumulado, envejecimiento prematuro y aumenta el riesgo de cáncer de piel.",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "claim": "Los protectores solares no bloquean completamente la radiación UV.",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "claim": "Un estudio preclínico mostró que una fórmula de protector solar con \"Smart Layers\" mejora la reparación de la barrera cutánea después de la exposición al sol.",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43047305/"
    },
    {
      "claim": "Un nanocompuesto de ZnO/mica recubierto con polifenoles de té combina protección UV y enfriamiento radiativo, reduciendo la sensación térmica bajo el sol.",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43049871/"
    },
    {
      "claim": "En una encuesta a 400 atletas de resistencia en Brasil, muchos reportaron condiciones dermatológicas asociadas a la exposición solar y hábitos de fotoprotección.",
      "sourceUrl": "https://pubmed.ncbi.nlm.nih.gov/43048974/"
    }
  ]
} as unknown as DraftPayload
