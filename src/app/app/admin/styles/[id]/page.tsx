import { StyleEditor } from "@/components/admin/styles/StyleEditor"

/** /app/admin/styles/[id] — editor d'un estil d'acompanyament (el gate d'admin és al layout). */
export default async function StyleEditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <StyleEditor id={id} />
}
