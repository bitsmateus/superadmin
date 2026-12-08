import * as React from 'react'
import { useParams } from 'react-router-dom'
import { TopBar } from '@/components/layout/TopBar'
import { PainelDeLinks } from '@/components/demoStudio/links/PainelDeLinks'
import { demoStudio } from '@/services/demoStudio'

/* Leads e Configurações do Demo Studio saíram em 08/12 (não eram usados): aqui ficou só a tela de links de uma demo. */

/* ------------------------------------------------------------------ /demo-studio/links e /demo-studio/demos/:id/links */

export function DemoLinksPage() {
  const { id } = useParams()
  const [nome, setNome] = React.useState('')
  React.useEffect(() => {
    if (id) demoStudio.obter(id).then((d) => setNome(d.name)).catch(() => undefined)
  }, [id])
  return (
    <>
      <TopBar compacto title="Links" subtitle={id ? nome : 'Demo Studio'}
        breadcrumbs={id
          ? [{ label: 'Demo Studio', to: '/demo-studio' }, { label: 'Demos', to: '/demo-studio?aba=demos' }, { label: nome || 'Demo', to: `/demo-studio/demos/${id}` }, { label: 'Links' }]
          : [{ label: 'Demo Studio', to: '/demo-studio' }, { label: 'Links' }]} />
      <div className="px-4 pb-10 lg:px-6"><PainelDeLinks demoId={id} /></div>
    </>
  )
}
