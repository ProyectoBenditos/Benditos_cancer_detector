"""Exercise actual WebGL in locally installed Chrome; save private QA evidence.

Requires web :3000 and the public CTChest artifacts on :8002. The comparison
option also exercises the documented comparison alias. Does not contact production.
"""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--chrome', default='C:/Program Files/Google/Chrome/Application/chrome.exe')
    parser.add_argument('--comparison', action='store_true', help='Also exercise ctchest-comparison alias')
    args = parser.parse_args()
    output = ROOT/'apps/api/.cache/lung-twin-qa'
    output.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chrome, headless=True,
                                              args=['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'])
        page = browser.new_page(viewport={'width':1440,'height':1100},device_scale_factor=1)
        errors, warnings = [], []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('console', lambda msg: warnings.append(msg.text) if msg.type in ['error','warning'] else None)
        page.goto('http://127.0.0.1:3000/demo/gemelo-pulmonar',wait_until='networkidle',timeout=90000)
        ready = page.get_by_text('Modelo 3D listo', exact=True)
        expect(ready).to_be_visible(timeout=90000)
        scene = page.get_by_role('application', name=re.compile('Gemelo pulmonar'))
        slices = page.get_by_role('region', name='Cortes de la tomografía')
        expect(page.locator('[data-ct-loaded=true]')).to_have_count(3, timeout=15000)
        assert scene.bounding_box()['x'] < slices.bounding_box()['x']
        help_control = page.locator('summary').filter(has_text='Controles del visor 3D')
        help_text = page.get_by_text('Arrastra o usa las flechas para girar', exact=True)
        expect(help_text).to_be_hidden()
        help_control.click()
        expect(help_text).to_be_visible()
        help_control.click()
        expect(help_text).to_be_hidden()
        candidates = page.locator('summary').filter(has_text='Candidatos del detector')
        expect(page.get_by_role('button', name='Enfocar', exact=True).first).to_be_hidden()
        candidates.click()
        expect(page.get_by_role('button', name='Enfocar', exact=True).first).to_be_visible()
        candidates.click()
        page.evaluate('window.scrollTo(0, 0)')
        page.screenshot(path=str(output/'twin-baseline.png'),full_page=True)
        assert page.locator('canvas').count() == 1
        control = page.get_by_role('button', name='Mapa de calor', exact=True)
        expect(control).to_have_attribute('aria-pressed', 'false')
        label = control.locator('..').get_by_text('Mapa de calor', exact=True)
        expect(label).to_be_hidden()
        control.hover()
        expect(label).to_be_visible()
        page.mouse.move(0, 0)
        page.get_by_role('button', name='Anatomía', exact=True).focus()
        page.keyboard.press('Tab')
        expect(control).to_be_focused()
        expect(label).to_be_visible()
        heat_off = page.locator('canvas').screenshot()
        control.click()
        expect(control).to_have_attribute('aria-pressed', 'true')
        page.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
        heat_on = page.locator('canvas').screenshot()
        assert heat_on != heat_off
        slice_heat = slices.get_by_role('button', name='Calor en cortes', exact=True)
        expect(slice_heat).to_have_attribute('aria-pressed', 'true')
        slice_heat.click()
        expect(slices.locator('image[href$="/heat.png"]')).to_have_count(0)
        slice_heat.click()
        expect(slices.locator('image[href$="/heat.png"]')).to_have_count(3)
        page.get_by_role('button', name='Ver pico', exact=True).click()
        expect(scene).to_have_attribute('data-navigation', 'focused', timeout=15000)
        expect(slices.get_by_text('Pico de activación HiResCAM', exact=True)).to_be_visible()
        expect(page.locator('[data-ct-loaded=true]')).to_have_count(3, timeout=15000)
        page.screenshot(path=str(output/'twin-activation.png'),full_page=True)
        # Keep 2D point selection in sync with the orthogonal plane indices.
        sagittal = page.get_by_label('Corte de detalle sagital',exact=True)
        before = int(sagittal.input_value())
        key = 'ArrowRight' if before < int(sagittal.get_attribute('max')) else 'ArrowLeft'
        page.get_by_role('application',name=re.compile('Detalle axial')).focus()
        page.keyboard.press(key)
        expect(sagittal).to_have_value(str(before+(1 if key == 'ArrowRight' else -1)))
        expect(slices.get_by_text('Punto en la TC', exact=True)).to_be_visible()
        page.get_by_label('Ampliación del detalle',exact=True).fill('4')
        expect(page.get_by_role('application',name=re.compile('Detalle axial'))).to_have_attribute('viewBox',re.compile(r'128 128$'))
        page.screenshot(path=str(output/'maps-native-zoom.png'),full_page=True)
        clipping = page.get_by_role('button', name='Recorte', exact=True)
        clipping.click()
        axial_clip = page.get_by_label('Recorte axial', exact=True)
        axial_clip.fill('0.65')
        expect(axial_clip).not_to_have_value('1')
        page.screenshot(path=str(output/'twin-clipped.png'),full_page=True)
        page.get_by_role('button', name='Restablecer vista', exact=True).click()
        expect(axial_clip).to_have_value('1')
        expect(slices.get_by_text('Punto en la TC', exact=True)).to_be_hidden()
        clipping.click()
        scene.focus()
        page.keyboard.press('ArrowRight')
        page.keyboard.press('+')
        options = page.get_by_role('button', name='Opciones', exact=True)
        options.click()
        page.emulate_media(reduced_motion='reduce')
        expect(page.get_by_role('button',name=re.compile('Respiraci.*ilustrativa'))).to_be_disabled()
        page.get_by_role('button', name='Explorar lóbulo superior derecho', exact=True).click()
        expect(scene).to_have_attribute('data-navigation', 'focused')
        options.click()
        page.set_viewport_size({'width':390,'height':844})
        # A clipped oversized canvas can hide overflow while putting anatomy offscreen.
        expect(page.locator('canvas')).to_be_visible()
        page.wait_for_function("document.querySelector('canvas').getBoundingClientRect().width <= window.innerWidth")
        expect(slices.get_by_role('application')).to_have_count(1)
        page.get_by_role('button', name='Coronal', exact=True).click()
        expect(slices.get_by_role('application', name=re.compile('Detalle coronal'))).to_be_visible()
        page.screenshot(path=str(output/'twin-mobile.png'),full_page=True)
        assert not page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        page.set_viewport_size({'width':320,'height':720})
        page.evaluate('window.scrollTo(0, 0)')
        expect(options).to_be_in_viewport()
        upload = page.get_by_role('button', name='Subir estudio', exact=True)
        studies = page.get_by_label('Estudios locales preparados')
        assert abs(upload.bounding_box()['y'] - studies.bounding_box()['y']) < 2
        upload.click()
        expect(page.locator('#twin-upload-files')).to_be_visible()
        upload.click()
        assert not page.evaluate('document.documentElement.scrollWidth > window.innerWidth')
        if args.comparison:
            page.set_viewport_size({'width':1440,'height':1100})
            page.get_by_label('Estudios locales preparados', exact=True).select_option('ctchest-comparison')
            expect(ready).to_be_visible(timeout=90000)
            options.click()
            page.get_by_role('checkbox',name=re.compile('Superponer segundo estudio')).check()
            page.screenshot(path=str(output/'twin-comparison.png'),full_page=True)
        result = {'page_errors':errors,'console_warnings':warnings,'canvas_count':page.locator('canvas').count(),
                  'mobile_overflow':False,'reduced_motion_respected':True,
                  'continuous_heat_changes_canvas':True,'three_native_planes_visible_on_desktop':True,
                  'mobile_plane_selector':True,'native_plane_indices_synchronized':True,
                  'detail_zoom_uses_original_pixels':True,'overview_navigation_returns':True,
                  'comparison_exercised':args.comparison,'title':page.title()}
        (output/'browser-check.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
        browser.close()
        assert not errors, errors
        assert not warnings, warnings
        print(json.dumps(result))


if __name__ == '__main__':
    main()
