import { supabase } from './supabase.js'

const form = document.getElementById('login-form')
const errorText = document.getElementById('error')

if (form) {
  form.addEventListener('submit', async (e) => {
	e.preventDefault()

	const email = document.getElementById('email').value
	const password = document.getElementById('password').value

	const { error } = await supabase.auth.signInWithPassword({
	  email,
	  password
	})

	if (error) {
	  errorText.textContent = error.message
	  return
	}

	window.location.href = 'dashboard.html'
  })
}

// Recuperación de contraseña: envía un enlace que abre reset-password.html.
// Esa URL debe estar permitida en Supabase (Authentication → URL Configuration → Redirect URLs).
const btnOlvide = document.getElementById('btn-olvide')
const mensajeText = document.getElementById('mensaje')

if (btnOlvide) {
	btnOlvide.addEventListener('click', async (e) => {
		e.preventDefault()
		errorText.textContent = ''
		mensajeText.textContent = ''

		const email = document.getElementById('email').value.trim()
		if (!email) {
			errorText.textContent = 'Escribe tu correo para enviarte el enlace de recuperación.'
			return
		}

		const { error } = await supabase.auth.resetPasswordForEmail(email, {
			redirectTo: new URL('reset-password.html', window.location.href).href
		})

		if (error) {
			errorText.textContent = error.message
			return
		}

		mensajeText.textContent = 'Si el correo está registrado, recibirás un enlace para cambiar tu contraseña.'
	})
}
