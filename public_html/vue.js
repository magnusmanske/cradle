'use strict';

let router ;
let app ;
let wd = new WikiData() ;

let subjects = {} ;

// Show a site-level error outside the Vue app, so it survives config/load
// problems (when we cannot mount the app at all).
function show_error ( msg ) {
	$('#app-error')
		.empty()
		.append ( $('<div class="container mt-3"></div>')
			.append ( $('<div class="alert alert-danger mb-0" role="alert"></div>').text ( msg ) ) ) ;
}

// Load and parse a wiki page's wikitext. Uses the MediaWiki CORS API
// (origin=*) rather than JSONP; `wd.getItemBatch` already relies on CORS.
function load_wikitext ( page , callback , error_callback ) {
	$.ajax ( {
		url : config.wikibase_api ,
		data : {
			action : 'parse' ,
			page : page ,
			prop : 'wikitext' ,
			format : 'json' ,
			origin : '*'
		} ,
		dataType : 'json' ,
		timeout : 15000
	} )
	.done ( function ( d ) {
		if ( typeof d.error != 'undefined' || typeof d.parse == 'undefined' || typeof d.parse.wikitext == 'undefined' ) {
			error_callback ( 'Page "' + page + '" could not be loaded.' ) ;
			return ;
		}
		callback ( d.parse.wikitext['*'] ) ;
	} )
	.fail ( function () {
		error_callback ( 'Page "' + page + '" could not be loaded. Check your connection and reload.' ) ;
	} ) ;
}

function normaliseProp ( prop ) {
	prop = String ( prop ).trim().toUpperCase() ;
	return /^P\d+$/.test(prop) ? prop : '' ;
} ;

// Remember which form the user was on before being sent to OAuth, so the
// return trip can bring them back to it (form values are stored separately).
function saveCradleReturnPath() {
	try {
		let p = window.location.hash.replace ( /^#/ , '' ) ;
		if ( p != '' && p != '/' ) sessionStorage.setItem ( 'cradle_login_return' , p ) ;
	} catch ( e ) {
		// sessionStorage unavailable; nothing we can do
	}
} ;

function takeCradleReturnPath() {
	try {
		let p = sessionStorage.getItem ( 'cradle_login_return' ) || '' ;
		if ( p != '' ) sessionStorage.removeItem ( 'cradle_login_return' ) ;
		return p ;
	} catch ( e ) {
		return '' ;
	}
} ;

// Parse the form definitions from the source page wikitext. Format:
//   == Subject name ==
//   :en:Label for the subject
//   ;P31:hardselect:Q5,Q6|softselect:Q5
//   ;P106
function parseSourceData ( wikitext ) {
	subjects = {} ;
	let key = '' ;
	let lines = wikitext.split ( /\r?\n/ ) ;
	$.each ( lines , function ( dummy , row ) {
		let m = row.match ( /^={2,}\s*(.+?)\s*=+\s*$/ ) ;
		if ( m !== null ) {
			key = m[1].trim().toLowerCase().replace ( /\s+/g , '_' ) ;
			if ( typeof subjects[key] == 'undefined' ) subjects[key] = { labels:{} , props:{} , instructions:{} , defaults:{} } ;
			return ;
		}
		if ( key == '' || typeof subjects[key] == 'undefined' ) return ;

		// Labels: ":en:Some label"
		if ( (m=row.match(/^:([A-Za-z][A-Za-z0-9_-]*):(.*)$/)) !== null ) {
			subjects[key].labels[m[1].toLowerCase()] = m[2].trim() ;
			return ;
		}

		// Statement options: ";P31:hardselect:Q5|softselect:Q6" or
		// ";descriptions:instruction:One line of help" for the term fields.
		if ( (m=row.match(/^;\s*(.+?)\s*:\s*(.+?)\s*$/)) !== null ) {
			let raw_prop = m[1].trim() ;
			let lad = raw_prop.toLowerCase() ;
			let is_lad = ( lad == 'labels' || lad == 'aliases' || lad == 'descriptions' ) ;
			if ( is_lad ) {
				if ( typeof subjects[key].instructions[lad] == 'undefined' ) subjects[key].instructions[lad] = '' ;
			} else {
				lad = '' ;
				let prop = normaliseProp ( raw_prop ) ;
				if ( prop == '' ) return ;
				if ( typeof subjects[key].props[prop] == 'undefined' ) subjects[key].props[prop] = {} ;
				var pv = subjects[key].props[prop] ;
			}
			$.each ( m[2].split ( '|' ) , function ( dummy2 , part ) {
				let p = part.match ( /^\s*(.+?)\s*:\s*(.+?)\s*$/ ) ;
				let opt_key , opt_val ;
				if ( p !== null ) {
					opt_key = p[1].trim().toLowerCase() ;
					opt_val = p[2].trim() ;
				} else if ( (p=part.match(/^\s*(.+?)\s*$/)) !== null ) {
					opt_key = p[1].trim().toLowerCase() ;
					opt_val = 1 ;
				} else {
					return ;
				}
				if ( is_lad ) {
					if ( opt_key == 'instruction' ) {
						subjects[key].instructions[lad] = opt_val ;
					} else {
						if ( typeof subjects[key].defaults[lad] == 'undefined' ) subjects[key].defaults[lad] = {} ;
						subjects[key].defaults[lad][opt_key] = opt_val ;
					}
				} else {
					pv[opt_key] = opt_val ;
				}
			} ) ;
			return ;
		}

		// Property without options: ";P31" or ";P31:"
		if ( (m=row.match(/^;\s*(.+?)\s*:?\s*$/)) !== null ) {
			let prop = normaliseProp ( m[1] ) ;
			if ( prop == '' ) return ;
			if ( typeof subjects[key].props[prop] == 'undefined' ) subjects[key].props[prop] = {} ;
		}
	} ) ;
} ;

function loadSourcePage ( callback ) {
	load_wikitext ( config.source_page , function ( wikitext ) {
		try {
			parseSourceData ( wikitext ) ;
		} catch ( e ) {
			console.log ( e ) ;
			show_error ( 'The form definitions could not be parsed.' ) ;
		}
		callback() ;
	} , function ( msg ) {
		show_error ( msg ) ;
		callback() ;
	} ) ;
} ;

$(document).ready ( function () {

    if ( typeof config == 'undefined' ) {
        $('#app').empty() ;
        show_error ( 'Configuration missing. Create public_html/config.js from config.js.template.' ) ;
        return ;
    }
    if ( typeof config.wikibase_api == 'undefined' || typeof config.cradle_api == 'undefined' ) {
        $('#app').empty() ;
        show_error ( 'Configuration incomplete: wikibase_api and cradle_api are required in config.js.' ) ;
        return ;
    }

    vue_components.toolname = 'cradle' ;
//    vue_components.components_base_url = 'https://tools.wmflabs.org/magnustools/resources/vue/' ; // For testing; turn off to use tools-static
	// The widar login text links to api.php?action=authorize; remember the
	// current form for any such link (including the one in login-status).
	$(document).on ( 'click' , 'a[href*="action=authorize"]' , saveCradleReturnPath ) ;
    Promise.all ( [
        vue_components.loadComponents ( ['wd-date','wd-link','tool-translate','tool-navbar','commons-thumbnail','widar','autodesc','typeahead-search','value-validator',
            'vue_components/prop-value.html',
            'vue_components/class-typeahead.html',
            'vue_components/main-page.html',
            'vue_components/subject-page.html',
            'vue_components/shex-page.html',
            'vue_components/login-status.html',
            ] )
    ] )
    .then ( () => {
        widar_api_url = config.cradle_api ;

        wd.set_custom_api ( config.wikibase_api , function () {
            wd_link_wd = wd ;
            $('#help_page').attr ( 'href' , wd.page_path.replace ( /\$1/ , config.source_page ) ) ;
            loadSourcePage ( function () {
              const routes = [
                { path: '/', component: MainPage , props:true },
                { path: '/item/:q', component: MainPage , props:true },
                { path: '/subject/:subject', component: SubjectPage , props:true },
                { path: '/subject/:subject/:q', component: SubjectPage , props:true },
                { path: '/shex/:e', component: ShexPage , props:true },
                { path: '/shex/:e/:q', component: ShexPage , props:true },
              ] ;
              router = new VueRouter({routes}) ;
              app = new Vue ( { router } ) .$mount('#app') ;
              // Returning from OAuth lands on the tool root; navigate back to
              // the form the user was editing. Its draft is restored by the page.
              let return_path = takeCradleReturnPath() ;
              if ( return_path != '' ) {
                router.replace ( return_path ) .catch ( function () {} ) ;
              }
            } ) ;
        } ) ;

    } )
    .catch ( function ( e ) {
        console.log ( e ) ;
        $('#app').empty() ;
        show_error ( 'Could not load the application. Please reload the page.' ) ;
    } ) ;
} ) ;
