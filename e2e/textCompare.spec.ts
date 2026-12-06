/**
 * El flujo que mas importa, de punta a punta: abrir dos archivos desde la
 * linea de comandos, copiar un bloque de un lado al otro y guardar.
 *
 * Las pruebas de `test/` cubren cada pieza por separado; esto comprueba lo que
 * solo existe con todas montadas: que el preload carga con el sandbox puesto,
 * que las rutas de argv llegan a una pestana, que el worker de diff arranca
 * desde `file://` y que el guardado cruza el puente y llega al disco.
 *
 * Nada depende del idioma de la interfaz, que en CI es el del sistema: se
 * localizan los elementos por su clase y el atajo de guardar es el mismo en
 * los cuatro idiomas.
 */

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page
} from '@playwright/test'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const FIXTURES = resolve('test/fixtures')

let dir: string
let app: ElectronApplication

test.beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cotejo-e2e-'))
})

test.afterEach(async () => {
  // Si una prueba falla con cambios sin guardar, cerrar preguntaria con un
  // dialogo nativo que nadie va a contestar. Destruir la ventana se lo salta.
  await app
    ?.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) window.destroy()
    })
    .catch(() => undefined)
  await app?.close()
  await rm(dir, { recursive: true, force: true })
})

/** Las lineas del archivo, sin depender de que Git lo sacara con CRLF. */
async function lines(path: string): Promise<string[]> {
  return (await readFile(path, 'utf8')).split(/\r?\n/)
}

test('copiar un bloque al otro lado y guardar lo escribe en el disco', async () => {
  const left = join(dir, 'izquierda.ts')
  const right = join(dir, 'derecha.ts')
  await copyFile(join(FIXTURES, 'left/src/app.ts'), left)
  await copyFile(join(FIXTURES, 'right/src/app.ts'), right)
  const leftBefore = await lines(left)
  const rightBefore = await lines(right)

  app = await electron.launch({
    args: ['.', left, right],
    env: { ...process.env, COTEJO_USER_DATA: join(dir, 'perfil') }
  })
  const window = await app.firstWindow()

  // El primer bloque es la linea `timeout: number`, que solo existe a la
  // derecha: copiar la izquierda encima la borra.
  const blocks = window.locator('.merge-block')
  await expect(blocks.first()).toBeVisible()
  const before = await blocks.count()

  await blocks.first().locator('.merge-arrow').first().click()
  await expect(blocks).toHaveCount(before - 1)

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S')

  const removed = rightBefore.indexOf('  timeout: number')
  expect(removed).toBeGreaterThan(-1)
  const expected = rightBefore.filter((_line, index) => index !== removed)
  try {
    await expect.poll(() => lines(right)).toEqual(expected)
  } catch (error) {
    // Si el guardado no llega al disco, lo que explica el porque esta en la
    // ventana: un dialogo de conflicto, un error en la barra de estado. Sin
    // esto, en CI solo se ve que el archivo no cambio.
    await test.info().attach('ventana', { body: await window.screenshot(), contentType: 'image/png' })
    const dialogs = await window.locator('[role="dialog"], [role="alertdialog"]').allInnerTexts()
    const alerts = await window.locator('.load-error').allInnerTexts()
    throw new Error(
      `El guardado no llego al disco.\nDialogos: ${JSON.stringify(dialogs)}\n` +
        `Errores: ${JSON.stringify(alerts)}`,
      { cause: error }
    )
  }
  expect(await lines(left)).toEqual(leftBefore)
})

test('cerrar una pestana con cambios pregunta, y guardar y cerrar los escribe', async () => {
  const left = join(dir, 'izquierda.ts')
  const right = join(dir, 'derecha.ts')
  await copyFile(join(FIXTURES, 'left/src/app.ts'), left)
  await copyFile(join(FIXTURES, 'right/src/app.ts'), right)
  const rightBefore = await lines(right)

  app = await electron.launch({
    args: ['.', left, right],
    env: { ...process.env, COTEJO_USER_DATA: join(dir, 'perfil') }
  })
  const window = await app.firstWindow()
  const closeShortcut = process.platform === 'darwin' ? 'Meta+W' : 'Control+W'

  const blocks = window.locator('.merge-block')
  await expect(blocks.first()).toBeVisible()
  await blocks.first().locator('.merge-arrow').first().click()
  await expect(window.locator('.tab-dirty')).toBeVisible()

  // Cancelar deja la pestana como estaba, con sus cambios.
  await window.keyboard.press(closeShortcut)
  const dialog = window.locator('[role="dialog"]')
  await expect(dialog).toBeVisible()
  await dialog.locator('.dialog-actions button').first().click()
  await expect(dialog).toBeHidden()
  // La de inicio no cuenta: esta siempre y no se cierra.
  await expect(window.locator('.tab:not(.tab-home)')).toHaveCount(1)
  expect(await lines(right)).toEqual(rightBefore)

  // Guardar y cerrar escribe el archivo y luego cierra.
  await window.keyboard.press(closeShortcut)
  await expect(dialog).toBeVisible()
  await dialog.locator('button.primary').click()

  await expect(window.locator('.tab:not(.tab-home)')).toHaveCount(0)
  await expect(window.locator('.tab-home.active')).toBeVisible()
  await expect.poll(() => lines(right)).not.toEqual(rightBefore)
})

test('cambiar el archivo de un panel con cambios pregunta antes de perderlos', async () => {
  const left = join(dir, 'izquierda.ts')
  const right = join(dir, 'derecha.ts')
  const other = join(dir, 'otro.ts')
  await copyFile(join(FIXTURES, 'left/src/app.ts'), left)
  await copyFile(join(FIXTURES, 'right/src/app.ts'), right)
  await copyFile(join(FIXTURES, 'left/src/app.ts'), other)
  const rightBefore = await lines(right)

  app = await electron.launch({
    args: ['.', left, right],
    env: { ...process.env, COTEJO_USER_DATA: join(dir, 'perfil') }
  })
  const window = await app.firstWindow()

  const blocks = window.locator('.merge-block')
  await expect(blocks.first()).toBeVisible()
  await blocks.first().locator('.merge-arrow').first().click()
  const dirty = window.locator('.path-slot .dirty-dot')
  await expect(dirty).toHaveCount(1)

  const path = window.locator('.path-slot input').nth(1)
  const dialog = window.locator('[role="dialog"]')
  const buttons = dialog.locator('.dialog-actions button')

  // Escribir en la ruta no carga nada hasta confirmar, y Escape lo deshace.
  // Antes, esta sola tecla ya sustituia el panel por el disco.
  await path.click()
  await path.press('End')
  await path.pressSequentially('x')
  await expect(dirty).toHaveCount(1)
  await path.press('Escape')
  await expect(path).toHaveValue(right)
  await expect(dirty).toHaveCount(1)

  // Confirmar otra ruta pregunta; cancelar deja el panel y la ruta como estaban.
  await path.fill(other)
  await path.press('Enter')
  await expect(dialog).toBeVisible()
  await buttons.nth(0).click()
  await expect(dialog).toBeHidden()
  await expect(path).toHaveValue(right)
  await expect(dirty).toHaveCount(1)

  // «Guardar y seguir» escribe el archivo y luego carga el otro.
  await path.fill(other)
  await path.press('Enter')
  await expect(dialog).toBeVisible()
  await dialog.locator('button.primary').click()
  await expect(path).toHaveValue(other)
  await expect(dirty).toHaveCount(0)
  await expect.poll(() => lines(right)).not.toEqual(rightBefore)

  // «Recargar» con cambios tambien pregunta, y «Seguir sin guardar» relee el
  // disco y los descarta. `otro.ts` es igual que la izquierda, asi que no hay
  // bloque que copiar: el cambio se escribe a mano. (La flecha que se pulsaba
  // aqui era una que quedaba del diff anterior.)
  const otherBefore = await lines(other)
  await window.locator('.diff-pane .cm-content').nth(1).click()
  await window.keyboard.type('x')
  await expect(dirty).toHaveCount(1)
  await window.locator('.toolbar button').last().click()
  await expect(dialog).toBeVisible()
  await buttons.nth(1).click()
  await expect(dirty).toHaveCount(0)
  expect(await lines(other)).toEqual(otherBefore)
})

/**
 * Dos archivos largos con altas y bajas de muchas lineas: cada una deja en el
 * otro panel un hueco de varias filas. Son de distinto tamano a cada lado
 * (12 frente a 5) para que un error en el alto de los huecos no se compense
 * entre paneles. Las lineas iguales son unicas, asi se puede buscar en un
 * panel la pareja de una linea del otro.
 */
function longPair(): { left: string; right: string } {
  const left: string[] = []
  const right: string[] = []
  for (let i = 0; i < 1200; i++) {
    if (i % 80 === 40) for (let k = 0; k < 12; k++) left.push(`solo izquierda ${i}.${k}`)
    if (i % 80 === 0) for (let k = 0; k < 5; k++) right.push(`solo derecha ${i}.${k}`)
    left.push(`linea ${i}`)
    right.push(i % 50 === 25 ? `linea ${i} cambiada` : `linea ${i}`)
  }
  return { left: `${left.join('\n')}\n`, right: `${right.join('\n')}\n` }
}

/**
 * Lo que se ve desalineado: cuanto se separa cada linea igual de su pareja
 * del otro panel, y que lineas marcadas no tienen flecha a su altura.
 */
async function misalignment(window: Page): Promise<{
  heights: number[]
  pairs: number
  worstPx: number
  withoutArrow: string[]
}> {
  return window.evaluate(() => {
    const [left, right] = [...document.querySelectorAll('.diff-pane .cm-scroller')] as HTMLElement[]
    const visible = (scroller: HTMLElement): HTMLElement[] => {
      const box = scroller.getBoundingClientRect()
      return ([...scroller.querySelectorAll('.cm-line')] as HTMLElement[]).filter((line) => {
        const r = line.getBoundingClientRect()
        return r.top >= box.top && r.bottom <= box.bottom
      })
    }
    const rightTops = new Map(
      visible(right!).map((line) => [line.textContent, line.getBoundingClientRect().top])
    )
    let pairs = 0
    let worstPx = 0
    const withoutArrow: string[] = []
    const arrows = ([...document.querySelectorAll('.merge-block')] as HTMLElement[]).map((b) =>
      b.getBoundingClientRect()
    )
    for (const line of visible(left!)) {
      const r = line.getBoundingClientRect()
      const twin = rightTops.get(line.textContent)
      if (/^linea \d+$/.test(line.textContent ?? '') && twin !== undefined) {
        pairs++
        worstPx = Math.max(worstPx, Math.abs(twin - r.top))
      }
      if (/cm-diff-(changed|orphan)/.test(line.className)) {
        const middle = (r.top + r.bottom) / 2
        if (!arrows.some((a) => middle >= a.top && middle <= a.bottom)) {
          withoutArrow.push(line.textContent ?? '')
        }
      }
    }
    return { heights: [left!.scrollHeight, right!.scrollHeight], pairs, worstPx, withoutArrow }
  })
}

test('en un archivo largo, saltar lejos deja cada linea junto a su pareja y su flecha', async () => {
  const left = join(dir, 'izquierda.txt')
  const right = join(dir, 'derecha.txt')
  const pair = longPair()
  await writeFile(left, pair.left)
  await writeFile(right, pair.right)

  app = await electron.launch({
    args: ['.', left, right],
    env: { ...process.env, COTEJO_USER_DATA: join(dir, 'perfil') }
  })
  const window = await app.firstWindow()
  await expect(window.locator('.merge-block').first()).toBeVisible()

  // Un salto como el de arrastrar la barra o pinchar en la regla de la
  // derecha: CodeMirror no ha pintado nada de lo que queda por encima, y solo
  // sabe de los huecos lo que ellos le dicen que miden.
  for (const fraction of [0.5, 0.85, 0.2]) {
    await window.evaluate((f) => {
      const scroller = document.querySelector('.diff-pane .cm-scroller') as HTMLElement
      scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) * f
      scroller.dispatchEvent(new Event('scroll'))
    }, fraction)

    await expect
      .poll(async () => {
        const seen = await misalignment(window)
        return seen.pairs > 0 && seen.worstPx <= 1 && seen.withoutArrow.length === 0
          ? 'alineado'
          : JSON.stringify(seen)
      })
      .toBe('alineado')
    const { heights } = await misalignment(window)
    expect(heights[0]).toBe(heights[1])
  }
})

test('un doble clic en una flecha copia el bloque una sola vez', async () => {
  const left = join(dir, 'izquierda.txt')
  const right = join(dir, 'derecha.txt')
  const leftLines = ['uno', 'dos', 'nueva 1', 'nueva 2', 'tres', '']
  await writeFile(left, leftLines.join('\n'))
  await writeFile(right, ['uno', 'dos', 'tres', ''].join('\n'))

  app = await electron.launch({
    args: ['.', left, right],
    env: { ...process.env, COTEJO_USER_DATA: join(dir, 'perfil') }
  })
  const window = await app.firstWindow()

  // El segundo clic llega antes que el diff del primero. Antes lo copiaba
  // otra vez con las lineas de antes, y «nueva 1» y «nueva 2» salian dos veces.
  const blocks = window.locator('.merge-block')
  await blocks.first().locator('.merge-arrow').first().dblclick()
  await expect(blocks).toHaveCount(0)

  await window.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S')
  await expect.poll(() => lines(right)).toEqual(leftLines)
})
