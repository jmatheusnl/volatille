export type ProductFaq = {
  question: string
  answer: string
}

export type Product = {
  id: string
  scent: string
  description: string
  size: string
  price: number
  categories: string[]
  image: string
  longDescription: string
  olfactoryNotes: string[]
  recommendedSpaces: string[]
  occasions: string[]
  faqs: ProductFaq[]
  keywords: string[]
}
