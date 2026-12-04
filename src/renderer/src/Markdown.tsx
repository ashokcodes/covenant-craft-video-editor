/**
 * Shows a reply written in Markdown. The text comes from a model, so HTML in it is not
 * interpreted. Links open in the browser, and a picture from the web is only fetched when
 * the user asks: fetching it tells that server whatever the address contains.
 */
import { type MouseEvent, memo, useState } from 'react'
import ReactMarkdown, { type Components, defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const EMBEDDED = /^data:image\/(png|jpeg|gif|webp);base64,/i

function Link({ href, children }: { href?: string; children?: React.ReactNode }) {
  if (!href || !/^(https?|mailto):/i.test(href)) return <span>{children}</span>
  const open = (event: MouseEvent) => {
    event.preventDefault()
    if (event.button <= 1) void window.api.openLink(href)
  }
  return (
    // The tooltip shows where it really goes, whatever the text says.
    <a href={href} title={href} onClick={open} onAuxClick={open}>
      {children}
    </a>
  )
}

function Picture({ src, alt }: { src?: string; alt?: string }) {
  const embedded = !!src && EMBEDDED.test(src)
  const [wanted, setWanted] = useState(false)
  const [failed, setFailed] = useState(false)
  const label = alt ? `: ${alt}` : ''
  if (!src || !(embedded || /^https:/i.test(src))) {
    // Not something that can be fetched safely; an ordinary web address can still be opened.
    return <Link href={src}>[picture{label}]</Link>
  }
  if (failed) return <Link href={embedded ? undefined : src}>[picture couldn't be loaded{label}]</Link>
  if (!embedded && !wanted) {
    return (
      <button
        className="show-picture"
        title={src}
        onClick={(event) => {
          // It may sit inside a link.
          event.preventDefault()
          event.stopPropagation()
          setWanted(true)
        }}
      >
        Show picture from {new URL(src).host}
        {label}
      </button>
    )
  }
  return <img src={src} alt={alt ?? ''} referrerPolicy="no-referrer" onError={() => setFailed(true)} />
}

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  img: ({ src, alt }) => <Picture src={typeof src === 'string' ? src : undefined} alt={alt} />,
  table: ({ children }) => (
    <div className="table">
      <table>{children}</table>
    </div>
  ),
}

const urls = (url: string, key: string) => (key === 'src' && EMBEDDED.test(url) ? url : defaultUrlTransform(url))

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} urlTransform={urls}>
        {text}
      </ReactMarkdown>
    </div>
  )
})
