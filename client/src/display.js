export const WIDTH = 480;
export const HEIGHT = 360;
export const CURVE = 0.09;

// match pointer mapping to the shader
export function sourceUV(u, v, crt) {
  const x = u * 2 - 1,
    y = v * 2 - 1;
  const factor = crt ? 1 + CURVE * (x * x + y * y) : 1;
  return {
    u: (x * factor + 1) / 2,
    v: (y * factor + 1) / 2,
  };
}
export function pointerPosition(x, y, rect, crt) {
  if (x < rect.left || y < rect.top || x > rect.right || y > rect.bottom)
    return null;
  const uv = sourceUV(
    (x - rect.left) / rect.width,
    (y - rect.top) / rect.height,
    crt
  );
  if (uv.u < 0 || uv.u > 1 || uv.v < 0 || uv.v > 1) return null;
  return {
    x: uv.u * WIDTH,
    y: uv.v * HEIGHT,
  };
}

const vertex = `attribute vec2 position; varying vec2 uv;
void main(){uv=position*.5+.5; gl_Position=vec4(position,0.,1.);}`;
const fragment = `precision mediump float;
uniform sampler2D image; uniform float crt;
varying vec2 uv;
void main(){
  vec2 p=uv*2.-1.;
  vec2 q=p*(1.+crt*${CURVE}*dot(p,p));
  vec2 st=q*.5+.5;
  vec2 edge=abs(q);
  float rounded=length(max(edge-vec2(.95),0.));
  if(max(edge.x,edge.y)>1. || rounded>.052){gl_FragColor=vec4(.015,.02,.03,1.);return;}
  vec3 color=texture2D(image,st).rgb;
  vec3 halo=(texture2D(image,st+vec2(1./480.,0.)).rgb+
             texture2D(image,st-vec2(1./480.,0.)).rgb)*.5;
  color+=crt*max(halo-.35,0.)*.22;
  color=mix(color,floor(color*31.+.5)/31.,crt);
  float scan=.92+.08*cos(st.y*360.*6.283185);
  float mask=.97+.03*cos(gl_FragCoord.x*2.094395);
  float vignette=1.-.22*pow(dot(p,p)*.5,2.);
  color*=mix(1.,scan*mask*vignette,crt);
  gl_FragColor=vec4(color,1.);
}`;

export class Display {
  constructor(canvas, source, onFailure) {
    this.canvas = canvas;
    this.source = source;
    this.onFailure = onFailure;
    this.resizeNeeded = true;
    new ResizeObserver(() => {
      this.resizeNeeded = true;
    }).observe(canvas);
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.gl = null;
      this.onFailure(true);
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.init();
      this.onFailure(!this.gl);
    });
    this.init();
  }
  init() {
    this.resizeNeeded = true;
    const gl = (this.gl = this.canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      preserveDrawingBuffer: false,
    }));
    if (!gl) {
      this.onFailure(true);
      return;
    }
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw Error(gl.getShaderInfoLog(shader));
      return shader;
    };
    try {
      const program = gl.createProgram();
      const vs = compile(gl.VERTEX_SHADER, vertex),
        fs = compile(gl.FRAGMENT_SHADER, fragment);
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.linkProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );
      const position = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      this.crtLocation = gl.getUniformLocation(program, 'crt');
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        WIDTH,
        HEIGHT,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null
      );
    } catch (error) {
      console.error(error);
      this.gl = null;
      this.onFailure(true);
    }
  }
  present(crt) {
    const gl = this.gl;
    if (!gl) return;
    const density = Math.min(devicePixelRatio, 2);
    if (this.resizeNeeded || density !== this.density) {
      const width = Math.round(this.canvas.clientWidth * density);
      const height = Math.round(this.canvas.clientHeight * density);
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width;
        this.canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      this.density = density;
      this.resizeNeeded = false;
    }
    gl.uniform1f(this.crtLocation, crt ? 1 : 0);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.source
    );
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }
}
