"use client"

import { useMemo } from "react"
import { CloudRain, Sun } from "lucide-react"
import { t } from "@/lib/locale/translations"
import { useLocale } from "@/lib/locale/locale-context"

// Tropical seasons (Northern Hemisphere): rainy May–Oct, dry Nov–Apr.
const seasons: { key: "home.season.wet" | "home.season.dry"; months: number[]; icon: typeof CloudRain }[] = [
  { key: "home.season.wet", months: [5, 6, 7, 8, 9, 10], icon: CloudRain },
  { key: "home.season.dry", months: [11, 12, 1, 2, 3, 4], icon: Sun }
]

function getSeason() {
  const now = new Date()
  const month = now.getMonth() + 1

  for (const season of seasons) {
    if (season.months.includes(month)) {
      return season
    }
  }

  return seasons[0]
}

export function SeasonalHero() {
  const { locale } = useLocale()
  const season = useMemo(() => getSeason(), [])
  const Icon = season.icon

  return (
    <div
      className="rounded-[20px] px-4 py-3 text-center text-sm font-medium text-[#1A1A1A]"
      style={{ backgroundColor: "#FFF9E6" }}
    >
      <Icon className="w-4 h-4 inline mr-1.5" />
      {t(season.key, locale)}
    </div>
  )
}
